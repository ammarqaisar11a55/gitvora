//! Branch listing and management.

use std::path::Path;

use serde::Serialize;

use super::runner::Git;
use super::validate;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    /// Short name (`main`, `origin/main`).
    pub name: String,
    /// Full ref (`refs/heads/main`).
    pub ref_name: String,
    pub is_remote: bool,
    pub is_current: bool,
    /// For remote branches: the remote name.
    pub remote: Option<String>,
    /// For local branches: the configured upstream (`origin/main`).
    pub upstream: Option<String>,
    pub upstream_gone: bool,
    pub ahead: u32,
    pub behind: u32,
    pub sha: String,
    pub last_commit_date: i64,
    pub last_commit_summary: String,
    pub last_commit_author: String,
}

const FORMAT: &str = "--format=%(refname)%00%(refname:short)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(objectname)%00%(committerdate:unix)%00%(contents:subject)%00%(HEAD)%00%(authorname)%00%(symref)";

pub fn parse_branches(raw: &str) -> Vec<Branch> {
    raw.lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.split('\0').collect();
            if f.len() < 10 {
                return None;
            }
            let ref_name = f[0].to_string();
            // Skip symbolic refs like refs/remotes/origin/HEAD.
            if !f[9].is_empty() {
                return None;
            }
            let is_remote = ref_name.starts_with("refs/remotes/");
            let name = f[1].to_string();
            let remote = if is_remote {
                ref_name.strip_prefix("refs/remotes/").and_then(|r| r.split('/').next()).map(String::from)
            } else {
                None
            };
            let track = f[3];
            let mut ahead = 0;
            let mut behind = 0;
            for part in track.split(", ") {
                if let Some(n) = part.strip_prefix("ahead ") {
                    ahead = n.trim().parse().unwrap_or(0);
                } else if let Some(n) = part.strip_prefix("behind ") {
                    behind = n.trim().parse().unwrap_or(0);
                }
            }
            Some(Branch {
                name,
                ref_name,
                is_remote,
                is_current: f[7] == "*",
                remote,
                upstream: if f[2].is_empty() { None } else { Some(f[2].to_string()) },
                upstream_gone: track == "gone",
                ahead,
                behind,
                sha: f[4].to_string(),
                last_commit_date: f[5].parse().unwrap_or(0),
                last_commit_summary: f[6].to_string(),
                last_commit_author: f[8].to_string(),
            })
        })
        .collect()
}

pub async fn list(git: &Git, repo: &Path) -> AppResult<Vec<Branch>> {
    let out = git.run_text(repo, &["for-each-ref", FORMAT, "--sort=-committerdate", "refs/heads", "refs/remotes"]).await?;
    Ok(parse_branches(&out))
}

/// Create `name` from `start_point` (or HEAD) and optionally check it out.
pub async fn create(git: &Git, repo: &Path, name: &str, start_point: Option<&str>, checkout: bool) -> AppResult<()> {
    validate::ref_name(name)?;
    let mut args: Vec<&str> = if checkout { vec!["checkout", "-b", name] } else { vec!["branch", name] };
    if let Some(sp) = start_point {
        validate::revision(sp)?;
        args.push(sp);
    }
    // Don't silently track a remote branch we're branching from; publishing sets upstream.
    args.insert(1, "--no-track");
    git.run(repo, &args).await?;
    Ok(())
}

/// Switch to an existing local branch, or create a tracking branch for a remote one.
pub async fn checkout(git: &Git, repo: &Path, name: &str, is_remote: bool) -> AppResult<()> {
    validate::revision(name)?;
    if is_remote {
        // origin/feature -> local feature tracking origin/feature
        let local = name.split_once('/').map(|(_, b)| b).unwrap_or(name);
        validate::ref_name(local)?;
        let exists = git.run(repo, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{local}")]).await.is_ok();
        if exists {
            git.run(repo, &["checkout", local, "--"]).await?;
        } else {
            git.run(repo, &["checkout", "-b", local, "--track", name, "--"]).await?;
        }
    } else {
        git.run(repo, &["checkout", name, "--"]).await?;
    }
    Ok(())
}

/// Check out a commit in detached HEAD state.
pub async fn checkout_detached(git: &Git, repo: &Path, sha: &str) -> AppResult<()> {
    validate::revision(sha)?;
    git.run(repo, &["checkout", "--detach", sha, "--"]).await?;
    Ok(())
}

pub async fn rename(git: &Git, repo: &Path, old: &str, new: &str) -> AppResult<()> {
    validate::ref_name(old)?;
    validate::ref_name(new)?;
    git.run(repo, &["branch", "-m", old, new]).await?;
    Ok(())
}

/// Delete a local branch. `force` allows deleting unmerged work (user must confirm).
pub async fn delete(git: &Git, repo: &Path, name: &str, force: bool) -> AppResult<()> {
    validate::ref_name(name)?;
    let flag = if force { "-D" } else { "-d" };
    git.run(repo, &["branch", flag, name]).await.map_err(|e| {
        if e.detail.as_deref().unwrap_or("").contains("not fully merged") {
            AppError::new(
                e.kind,
                format!("The branch “{name}” is not fully merged. Delete it anyway to discard its unmerged commits."),
            )
            .with_detail(e.detail.clone().unwrap_or_default())
        } else {
            e
        }
    })?;
    Ok(())
}

/// Delete a branch on the remote (`git push <remote> --delete <branch>`).
pub async fn delete_remote(
    git: &Git,
    repo: &Path,
    remote: &str,
    branch: &str,
    env: Vec<(std::ffi::OsString, std::ffi::OsString)>,
) -> AppResult<()> {
    validate::remote_name(remote)?;
    validate::ref_name(branch)?;
    git.run_with(
        repo,
        &["push", remote, "--delete", &format!("refs/heads/{branch}")],
        super::runner::RunOptions { env, ..Default::default() },
    )
    .await?;
    Ok(())
}

pub async fn set_upstream(git: &Git, repo: &Path, branch: &str, upstream: &str) -> AppResult<()> {
    validate::ref_name(branch)?;
    validate::revision(upstream)?;
    let flag = format!("--set-upstream-to={upstream}");
    git.run(repo, &["branch", &flag, branch]).await?;
    Ok(())
}

pub async fn unset_upstream(git: &Git, repo: &Path, branch: &str) -> AppResult<()> {
    validate::ref_name(branch)?;
    git.run(repo, &["branch", "--unset-upstream", branch]).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_for_each_ref() {
        let raw = "refs/heads/main\0main\0origin/main\0ahead 2, behind 1\0abc\0100\0Fix\0*\0Ann\0\n\
refs/heads/old\0old\0origin/old\0gone\0def\050\0Old\0 \0Bo\0\n\
refs/remotes/origin/HEAD\0origin\0\0\0abc\0100\0Fix\0 \0Ann\0refs/remotes/origin/main\n\
refs/remotes/origin/main\0origin/main\0\0\0abc\0100\0Fix\0 \0Ann\0\n";
        let b = parse_branches(raw);
        assert_eq!(b.len(), 3);
        assert!(b[0].is_current);
        assert_eq!((b[0].ahead, b[0].behind), (2, 1));
        assert_eq!(b[0].upstream.as_deref(), Some("origin/main"));
        assert!(b[1].upstream_gone);
        assert!(b[2].is_remote);
        assert_eq!(b[2].remote.as_deref(), Some("origin"));
        assert_eq!(b[2].name, "origin/main");
    }
}
