//! Stash management.

use std::path::Path;

use serde::Serialize;

use super::diff::{parse_diff, FileDiff};
use super::log::CommitFile;
use super::runner::{Git, RunOptions};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    /// `stash@{0}`
    pub name: String,
    pub index: u32,
    pub sha: String,
    pub message: String,
    /// Branch the stash was created on, when recognisable from the message.
    pub branch: Option<String>,
    pub date: i64,
}

fn stash_ref(index: u32) -> String {
    format!("stash@{{{index}}}")
}

pub fn parse_stash_list(raw: &str) -> Vec<StashEntry> {
    raw.lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.splitn(4, '\0').collect();
            if f.len() < 4 {
                return None;
            }
            let name = f[0].to_string();
            let index = name.trim_start_matches("stash@{").trim_end_matches('}').parse().ok()?;
            let message = f[2].to_string();
            // "WIP on main: abc msg" / "On main: msg"
            let branch = message
                .strip_prefix("WIP on ")
                .or_else(|| message.strip_prefix("On "))
                .and_then(|r| r.split_once(':'))
                .map(|(b, _)| b.to_string());
            Some(StashEntry { name, index, sha: f[1].to_string(), message, branch, date: f[3].parse().unwrap_or(0) })
        })
        .collect()
}

pub async fn list(git: &Git, repo: &Path) -> AppResult<Vec<StashEntry>> {
    let out = git
        .run_with(
            repo,
            &["stash", "list", "--format=%gd%x00%H%x00%gs%x00%ct"],
            RunOptions { ok_codes: vec![128], ..Default::default() },
        )
        .await?;
    Ok(parse_stash_list(&out.stdout_str()))
}

/// Stash all changes including untracked files.
pub async fn push(git: &Git, repo: &Path, message: Option<&str>, paths: &[String]) -> AppResult<()> {
    let mut args: Vec<&str> = vec!["stash", "push", "--include-untracked"];
    if let Some(m) = message.filter(|m| !m.trim().is_empty()) {
        args.push("--message");
        args.push(m);
    }
    if !paths.is_empty() {
        args.push("--");
        for p in paths {
            super::validate::relative_path(p)?;
            args.push(p);
        }
    }
    let out = git.run(repo, &args).await?;
    if out.stdout_str().contains("No local changes to save") {
        return Err(AppError::invalid("There are no local changes to stash."));
    }
    Ok(())
}

pub async fn apply(git: &Git, repo: &Path, index: u32, pop: bool) -> AppResult<()> {
    let r = stash_ref(index);
    let verb = if pop { "pop" } else { "apply" };
    match git.run(repo, &["stash", verb, "--index", &r]).await {
        Ok(_) => Ok(()),
        // --index fails when the staged state can't be restored; retry without it.
        Err(e) if e.detail.as_deref().unwrap_or("").contains("Try without --index") => {
            git.run(repo, &["stash", verb, &r]).await?;
            Ok(())
        }
        Err(e) => Err(e),
    }
}

pub async fn drop(git: &Git, repo: &Path, index: u32) -> AppResult<()> {
    let r = stash_ref(index);
    git.run(repo, &["stash", "drop", &r]).await?;
    Ok(())
}

/// Files in a stash, including untracked files stored in its third parent.
pub async fn files(git: &Git, repo: &Path, index: u32) -> AppResult<Vec<CommitFile>> {
    let r = stash_ref(index);
    let out = git.run(repo, &["stash", "show", "--include-untracked", "--name-status", "-z", "--find-renames", &r]).await?;
    let raw = out.stdout_str();
    let mut files = Vec::new();
    let mut it = raw.split('\0').filter(|s| !s.is_empty());
    while let Some(status) = it.next() {
        let code = status.chars().next().unwrap_or('M');
        if code == 'R' || code == 'C' {
            let old = it.next().unwrap_or_default().to_string();
            let new = it.next().unwrap_or_default().to_string();
            files.push(CommitFile {
                path: new,
                old_path: Some(old),
                status: code.to_string(),
                additions: None,
                deletions: None,
                binary: false,
            });
        } else {
            let path = it.next().unwrap_or_default().to_string();
            files.push(CommitFile {
                path,
                old_path: None,
                status: code.to_string(),
                additions: None,
                deletions: None,
                binary: false,
            });
        }
    }
    Ok(files)
}

pub async fn file_diff(git: &Git, repo: &Path, index: u32, path: &str) -> AppResult<FileDiff> {
    super::validate::relative_path(path)?;
    let r = stash_ref(index);
    let limits = Some((super::diff::DEFAULT_MAX_DIFF_BYTES, super::diff::DEFAULT_MAX_DIFF_LINES));
    // Tracked changes: stash commit vs. its first parent (the HEAD it was made on).
    let base = format!("{r}^1");
    let out = git.run(repo, &["diff", "--no-color", "--no-ext-diff", "--patch", "--find-renames", &base, &r, "--", path]).await?;
    if let Some(d) = parse_diff(&out.stdout, limits).into_iter().next() {
        return Ok(d);
    }
    // Untracked files live in the stash's third parent.
    let untracked = format!("{r}^3");
    let out = git
        .run_with(
            repo,
            &["show", "--format=", "--no-color", "--no-ext-diff", "--patch", &untracked, "--", path],
            RunOptions { ok_codes: vec![128], ..Default::default() },
        )
        .await?;
    parse_diff(&out.stdout, limits)
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("No changes for this file in the stash."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_stash_list() {
        let raw = "stash@{0}\0abc\0WIP on main: 123 msg\0100\nstash@{1}\0def\0On feature/x: custom\0200\n";
        let s = parse_stash_list(raw);
        assert_eq!(s.len(), 2);
        assert_eq!(s[0].index, 0);
        assert_eq!(s[0].branch.as_deref(), Some("main"));
        assert_eq!(s[1].branch.as_deref(), Some("feature/x"));
        assert_eq!(s[1].message, "On feature/x: custom");
    }
}
