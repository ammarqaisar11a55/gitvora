//! Remotes and network synchronization (fetch / pull / push).

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Remote {
    pub name: String,
    pub fetch_url: String,
    pub push_url: String,
}

pub fn parse_remotes(raw: &str) -> Vec<Remote> {
    let mut remotes: Vec<Remote> = Vec::new();
    for line in raw.lines() {
        let mut parts = line.split_whitespace();
        let (Some(name), Some(url), Some(kind)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let idx = match remotes.iter().position(|r| r.name == name) {
            Some(i) => i,
            None => {
                remotes.push(Remote { name: name.into(), fetch_url: String::new(), push_url: String::new() });
                remotes.len() - 1
            }
        };
        if kind == "(fetch)" {
            remotes[idx].fetch_url = url.into();
        } else if kind == "(push)" {
            remotes[idx].push_url = url.into();
        }
    }
    remotes
}

pub async fn list(git: &Git, repo: &Path) -> AppResult<Vec<Remote>> {
    Ok(parse_remotes(&git.run_text(repo, &["remote", "-v"]).await?))
}

pub async fn get_url(git: &Git, repo: &Path, name: &str) -> AppResult<Option<String>> {
    validate::remote_name(name)?;
    let out =
        git.run_with(repo, &["remote", "get-url", name], RunOptions { ok_codes: vec![2, 128], ..Default::default() }).await?;
    Ok(if out.code == 0 { Some(out.stdout_str().trim().to_string()) } else { None })
}

pub async fn add(git: &Git, repo: &Path, name: &str, url: &str) -> AppResult<()> {
    validate::remote_name(name)?;
    validate::remote_url(url)?;
    git.run(repo, &["remote", "add", "--", name, url.trim()]).await?;
    Ok(())
}

pub async fn set_url(git: &Git, repo: &Path, name: &str, url: &str) -> AppResult<()> {
    validate::remote_name(name)?;
    validate::remote_url(url)?;
    git.run(repo, &["remote", "set-url", "--", name, url.trim()]).await?;
    Ok(())
}

pub async fn remove(git: &Git, repo: &Path, name: &str) -> AppResult<()> {
    validate::remote_name(name)?;
    git.run(repo, &["remote", "remove", name]).await?;
    Ok(())
}

pub async fn rename(git: &Git, repo: &Path, old: &str, new: &str) -> AppResult<()> {
    validate::remote_name(old)?;
    validate::remote_name(new)?;
    git.run(repo, &["remote", "rename", old, new]).await?;
    Ok(())
}

pub async fn fetch(git: &Git, repo: &Path, remote: Option<&str>, opts: RunOptions) -> AppResult<()> {
    let mut args = vec!["fetch", "--progress", "--prune"];
    match remote {
        Some(r) => {
            validate::remote_name(r)?;
            args.push(r);
        }
        None => args.push("--all"),
    }
    git.run_with(repo, &args, opts).await?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PullStrategy {
    /// Use whatever the user's git config says.
    Default,
    Merge,
    Rebase,
    FastForwardOnly,
}

pub async fn pull(
    git: &Git,
    repo: &Path,
    remote: &str,
    branch: Option<&str>,
    strategy: PullStrategy,
    opts: RunOptions,
) -> AppResult<()> {
    validate::remote_name(remote)?;
    let mut args = vec!["pull", "--progress"];
    match strategy {
        PullStrategy::Default => {}
        PullStrategy::Merge => args.push("--no-rebase"),
        PullStrategy::Rebase => args.push("--rebase"),
        PullStrategy::FastForwardOnly => args.push("--ff-only"),
    }
    args.push(remote);
    if let Some(b) = branch {
        validate::ref_name(b)?;
        args.push(b);
    }
    git.run_with(repo, &args, opts).await?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ForceMode {
    None,
    /// `--force-with-lease`: refuses if the remote moved since our last fetch.
    WithLease,
}

pub async fn push(
    git: &Git,
    repo: &Path,
    remote: &str,
    branch: &str,
    set_upstream: bool,
    force: ForceMode,
    opts: RunOptions,
) -> AppResult<()> {
    validate::remote_name(remote)?;
    validate::ref_name(branch)?;
    let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
    let mut args = vec!["push", "--progress"];
    if set_upstream {
        args.push("--set-upstream");
    }
    if force == ForceMode::WithLease {
        args.push("--force-with-lease");
    }
    args.push(remote);
    args.push(&refspec);
    git.run_with(repo, &args, opts).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_remote_v() {
        let raw = "origin\tgit@github.com:a/b.git (fetch)\norigin\tgit@github.com:a/b.git (push)\nupstream\thttps://x/y.git (fetch)\nupstream\thttps://x/y-push.git (push)\n";
        let r = parse_remotes(raw);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].name, "origin");
        assert_eq!(r[1].push_url, "https://x/y-push.git");
    }
}
