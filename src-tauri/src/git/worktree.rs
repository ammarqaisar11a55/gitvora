//! Git worktrees.

use std::path::Path;

use serde::Serialize;

use super::runner::Git;
use super::validate;
use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub head: Option<String>,
    pub branch: Option<String>,
    pub bare: bool,
    pub detached: bool,
    pub locked: bool,
    pub prunable: bool,
    pub is_main: bool,
}

pub fn parse_worktrees(raw: &str) -> Vec<Worktree> {
    let mut list = Vec::new();
    let mut cur: Option<Worktree> = None;
    for line in raw.lines() {
        if line.is_empty() {
            if let Some(w) = cur.take() {
                list.push(w);
            }
            continue;
        }
        let (key, value) = line.split_once(' ').unwrap_or((line, ""));
        match key {
            "worktree" => {
                if let Some(w) = cur.take() {
                    list.push(w);
                }
                cur = Some(Worktree { path: value.to_string(), ..Default::default() });
            }
            _ => {
                let Some(w) = cur.as_mut() else { continue };
                match key {
                    "HEAD" => w.head = Some(value.to_string()),
                    "branch" => w.branch = Some(value.trim_start_matches("refs/heads/").to_string()),
                    "bare" => w.bare = true,
                    "detached" => w.detached = true,
                    "locked" => w.locked = true,
                    "prunable" => w.prunable = true,
                    _ => {}
                }
            }
        }
    }
    if let Some(w) = cur.take() {
        list.push(w);
    }
    if let Some(first) = list.first_mut() {
        first.is_main = true;
    }
    list
}

pub async fn list(git: &Git, repo: &Path) -> AppResult<Vec<Worktree>> {
    Ok(parse_worktrees(&git.run_text(repo, &["worktree", "list", "--porcelain"]).await?))
}

/// Add a worktree at `path`. With `new_branch`, creates that branch from `start`.
pub async fn add(
    git: &Git,
    repo: &Path,
    path: &str,
    branch: Option<&str>,
    new_branch: Option<&str>,
    start: Option<&str>,
) -> AppResult<()> {
    let dir = validate::absolute_dir(path)?;
    let dir_s = dir.to_string_lossy().to_string();
    let mut args: Vec<&str> = vec!["worktree", "add"];
    if let Some(nb) = new_branch {
        validate::ref_name(nb)?;
        args.push("-b");
        args.push(nb);
    }
    args.push("--");
    args.push(&dir_s);
    if let Some(b) = branch {
        validate::revision(b)?;
        args.push(b);
    } else if let Some(s) = start {
        validate::revision(s)?;
        args.push(s);
    }
    git.run(repo, &args).await?;
    Ok(())
}

pub async fn remove(git: &Git, repo: &Path, path: &str, force: bool) -> AppResult<()> {
    let dir = validate::absolute_dir(path)?;
    let dir_s = dir.to_string_lossy().to_string();
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push("--");
    args.push(&dir_s);
    git.run(repo, &args).await?;
    Ok(())
}

pub async fn prune(git: &Git, repo: &Path) -> AppResult<()> {
    git.run(repo, &["worktree", "prune"]).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain() {
        let raw =
            "worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /wt/feature\nHEAD def\ndetached\nlocked reason\n\n";
        let w = parse_worktrees(raw);
        assert_eq!(w.len(), 2);
        assert!(w[0].is_main);
        assert_eq!(w[0].branch.as_deref(), Some("main"));
        assert!(w[1].detached && w[1].locked);
    }
}
