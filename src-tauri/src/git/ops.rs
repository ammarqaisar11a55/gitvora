//! Working-copy operations: staging, discarding, committing, merging and
//! history operations (revert, cherry-pick, undo).

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::{AppError, AppResult, ErrorKind};

pub async fn has_head(git: &Git, repo: &Path) -> bool {
    git.run_with(repo, &["rev-parse", "--verify", "--quiet", "HEAD"], RunOptions { ok_codes: vec![1], ..Default::default() })
        .await
        .map(|o| o.code == 0)
        .unwrap_or(false)
}

fn check_paths(paths: &[String]) -> AppResult<()> {
    if paths.is_empty() {
        return Err(AppError::invalid("No files selected."));
    }
    for p in paths {
        validate::relative_path(p)?;
    }
    Ok(())
}

fn with_paths<'a>(mut args: Vec<&'a str>, paths: &'a [String]) -> Vec<&'a str> {
    args.push("--");
    args.extend(paths.iter().map(String::as_str));
    args
}

/// Stage files (including deletions and untracked files).
pub async fn stage(git: &Git, repo: &Path, paths: &[String]) -> AppResult<()> {
    check_paths(paths)?;
    git.run(repo, &with_paths(vec!["add", "--all"], paths)).await?;
    Ok(())
}

pub async fn stage_all(git: &Git, repo: &Path) -> AppResult<()> {
    git.run(repo, &["add", "--all", "--", "."]).await?;
    Ok(())
}

/// Remove files from the index, keeping working-tree changes.
pub async fn unstage(git: &Git, repo: &Path, paths: &[String]) -> AppResult<()> {
    check_paths(paths)?;
    if has_head(git, repo).await {
        git.run(repo, &with_paths(vec!["reset", "--quiet", "HEAD"], paths)).await?;
    } else {
        git.run(repo, &with_paths(vec!["rm", "--cached", "-r", "--quiet", "--ignore-unmatch"], paths)).await?;
    }
    Ok(())
}

pub async fn unstage_all(git: &Git, repo: &Path) -> AppResult<()> {
    if has_head(git, repo).await {
        git.run(repo, &["reset", "--quiet", "HEAD", "--"]).await?;
    } else {
        git.run(repo, &["rm", "--cached", "-r", "--quiet", "--ignore-unmatch", "--", "."]).await?;
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscardItem {
    pub path: String,
    pub old_path: Option<String>,
    /// `untracked`, `added`, `renamed`, `copied`, `deleted`, `conflicted`, `modified`, `typeChanged`.
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiscardResult {
    pub trashed: Vec<String>,
}

/// Restore files to their committed state. Current file contents are moved to
/// the desktop trash first so they can be recovered, unless `permanent` is set.
pub async fn discard(git: &Git, repo: &Path, items: &[DiscardItem], permanent: bool) -> AppResult<DiscardResult> {
    if items.is_empty() {
        return Err(AppError::invalid("No files selected."));
    }
    for i in items {
        validate::relative_path(&i.path)?;
        if let Some(o) = &i.old_path {
            validate::relative_path(o)?;
        }
    }
    let head = has_head(git, repo).await;

    // 1. Move current working-tree contents to the trash (or delete permanently).
    let mut result = DiscardResult::default();
    let mut to_trash = Vec::new();
    for i in items {
        let p = repo.join(&i.path);
        if p.symlink_metadata().is_ok() && i.kind != "deleted" {
            // Submodule directories are reset by git, not trashed.
            if p.is_dir() && p.join(".git").exists() {
                continue;
            }
            to_trash.push((i.path.clone(), p));
        }
    }
    if !to_trash.is_empty() {
        if permanent {
            for (_, p) in &to_trash {
                if p.is_dir() {
                    std::fs::remove_dir_all(p)?;
                } else {
                    std::fs::remove_file(p)?;
                }
            }
        } else {
            // Prefer the desktop Trash portal: it reaches the user's real trash
            // even from inside the snap sandbox. Fall back to the trash crate.
            let mut remaining = Vec::new();
            for (_, p) in &to_trash {
                if !crate::filesystem::portal::trash(p).unwrap_or(false) {
                    remaining.push(p.clone());
                }
            }
            if !remaining.is_empty() {
                if crate::filesystem::portal::in_snap() {
                    return Err(AppError::new(
                        ErrorKind::Io,
                        "Could not move the discarded files to the trash. You can discard them permanently instead.",
                    ));
                }
                trash::delete_all(&remaining).map_err(|e| {
                    AppError::new(
                        ErrorKind::Io,
                        "Could not move the discarded files to the trash. You can discard them permanently instead.",
                    )
                    .with_detail(e.to_string())
                })?;
            }
            result.trashed = to_trash.iter().map(|(n, _)| n.clone()).collect();
        }
    }

    // 2. Reset index + worktree for tracked paths.
    let mut remove_from_index: Vec<String> = Vec::new();
    let mut restore_from_head: Vec<String> = Vec::new();
    for i in items {
        match i.kind.as_str() {
            "untracked" => {}
            "added" | "copied" => remove_from_index.push(i.path.clone()),
            "renamed" => {
                remove_from_index.push(i.path.clone());
                if let Some(o) = &i.old_path {
                    restore_from_head.push(o.clone());
                }
            }
            _ => {
                if head {
                    restore_from_head.push(i.path.clone());
                } else {
                    remove_from_index.push(i.path.clone());
                }
            }
        }
    }
    if !remove_from_index.is_empty() {
        git.run(repo, &with_paths(vec!["rm", "--cached", "-r", "--quiet", "--force", "--ignore-unmatch"], &remove_from_index))
            .await?;
    }
    if !restore_from_head.is_empty() {
        git.run(repo, &with_paths(vec!["checkout", "HEAD"], &restore_from_head)).await?;
    }
    Ok(result)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitRequest {
    pub summary: String,
    pub description: Option<String>,
    pub amend: bool,
    /// Commit even when nothing is staged (only meaningful with `amend`).
    #[serde(default)]
    pub allow_empty: bool,
    /// Skip pre-commit / commit-msg hooks (`--no-verify`). Only set after the
    /// user explicitly chose to bypass a failing hook.
    #[serde(default)]
    pub no_verify: bool,
}

/// Names of commit hooks that are installed and executable.
pub async fn active_commit_hooks(git: &Git, repo: &Path) -> Vec<String> {
    let Ok(dir) = git.run_text(repo, &["rev-parse", "--git-path", "hooks"]).await else { return vec![] };
    let dir = repo.join(dir.trim());
    ["pre-commit", "prepare-commit-msg", "commit-msg"]
        .iter()
        .filter(|h| {
            std::fs::metadata(dir.join(h))
                .map(|m| {
                    use std::os::unix::fs::PermissionsExt;
                    m.is_file() && m.permissions().mode() & 0o111 != 0
                })
                .unwrap_or(false)
        })
        .map(|h| h.to_string())
        .collect()
}

pub fn commit_message(summary: &str, description: Option<&str>) -> AppResult<String> {
    let summary = summary.trim();
    if summary.is_empty() {
        return Err(AppError::invalid("A commit summary is required."));
    }
    let mut msg = summary.to_string();
    if let Some(d) = description.map(str::trim).filter(|d| !d.is_empty()) {
        msg.push_str("\n\n");
        msg.push_str(d);
    }
    msg.push('\n');
    Ok(msg)
}

/// Commit the index. Hooks and signing follow the user's git configuration.
pub async fn commit(git: &Git, repo: &Path, req: &CommitRequest) -> AppResult<String> {
    let msg = commit_message(&req.summary, req.description.as_deref())?;
    let mut args = vec!["commit", "--cleanup=strip", "-F", "-"];
    if req.amend {
        args.push("--amend");
    }
    if req.allow_empty {
        args.push("--allow-empty");
    }
    if req.no_verify {
        args.push("--no-verify");
    }
    let hooks = active_commit_hooks(git, repo).await;
    git.run_with(repo, &args, RunOptions { stdin: Some(msg.into_bytes()), ..Default::default() }).await.map_err(|e| {
        let d = e.detail.clone().unwrap_or_default();
        if d.contains("Please tell me who you are") || d.contains("unable to auto-detect email") {
            AppError::invalid("Your Git name and email are not configured. Set them in Settings › Git.").with_detail(d)
        } else if d.contains("gpg failed") || d.contains("failed to sign") {
            AppError::new(ErrorKind::Git, "Signing the commit failed. Check your GPG/SSH signing configuration.").with_detail(d)
        } else if e.kind == ErrorKind::Git && !hooks.is_empty() && !req.no_verify {
            AppError::new(ErrorKind::HookFailed, format!("The {} hook stopped the commit.", hooks.join(" / "))).with_detail(d)
        } else {
            e
        }
    })?;
    Ok(git.run_text(repo, &["rev-parse", "HEAD"]).await?.trim().to_string())
}

/// Undo the last commit, keeping its changes staged. Refuses for merge commits.
pub async fn undo_last_commit(git: &Git, repo: &Path) -> AppResult<()> {
    let parents = git.run_text(repo, &["rev-list", "--parents", "-n", "1", "HEAD"]).await?;
    let count = parents.split_whitespace().count().saturating_sub(1);
    match count {
        0 => {
            // Root commit: drop HEAD but keep the index.
            git.run(repo, &["update-ref", "-d", "HEAD"]).await?;
        }
        1 => {
            git.run(repo, &["reset", "--soft", "HEAD~1"]).await?;
        }
        _ => return Err(AppError::invalid("Merge commits cannot be undone this way.")),
    }
    Ok(())
}

pub async fn merge(git: &Git, repo: &Path, branch: &str, squash: bool, no_ff: bool) -> AppResult<()> {
    validate::revision(branch)?;
    let mut args = vec!["merge", "--no-edit"];
    if squash {
        args.push("--squash");
    } else if no_ff {
        args.push("--no-ff");
    }
    args.push(branch);
    git.run(repo, &args).await?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SequencerAction {
    Abort,
    Continue,
    Skip,
}

/// Abort / continue / skip an in-progress merge, rebase, cherry-pick or revert.
pub async fn sequencer(git: &Git, repo: &Path, operation: super::repo::OperationKind, action: SequencerAction) -> AppResult<()> {
    use super::repo::OperationKind as K;
    let cmd = match operation {
        K::Merge => "merge",
        K::Rebase => "rebase",
        K::CherryPick => "cherry-pick",
        K::Revert => "revert",
        K::None => return Err(AppError::invalid("No operation is in progress.")),
    };
    let flag = match action {
        SequencerAction::Abort => "--abort",
        SequencerAction::Continue => "--continue",
        SequencerAction::Skip => "--skip",
    };
    if operation == K::Merge && action == SequencerAction::Skip {
        return Err(AppError::invalid("A merge cannot be skipped."));
    }
    // `--continue` may open an editor for the message; GIT_EDITOR=true accepts the default.
    git.run(repo, &[cmd, flag]).await?;
    Ok(())
}

pub async fn revert(git: &Git, repo: &Path, sha: &str) -> AppResult<()> {
    validate::revision(sha)?;
    // Merge commits need a mainline; use the first parent like most GUIs.
    let parents = git.run_text(repo, &["rev-list", "--parents", "-n", "1", sha]).await?;
    if parents.split_whitespace().count() > 2 {
        git.run(repo, &["revert", "--no-edit", "-m", "1", sha]).await?;
    } else {
        git.run(repo, &["revert", "--no-edit", sha]).await?;
    }
    Ok(())
}

pub async fn cherry_pick(git: &Git, repo: &Path, shas: &[String]) -> AppResult<()> {
    if shas.is_empty() {
        return Err(AppError::invalid("No commits selected."));
    }
    let mut args = vec!["cherry-pick"];
    for s in shas {
        validate::revision(s)?;
        args.push(s);
    }
    git.run(repo, &args).await?;
    Ok(())
}

/// Reset the current branch to `sha`. Only `soft` and `mixed` are offered: they never lose work.
pub async fn reset(git: &Git, repo: &Path, sha: &str, mode: &str) -> AppResult<()> {
    validate::revision(sha)?;
    let flag = match mode {
        "soft" => "--soft",
        "mixed" => "--mixed",
        _ => return Err(AppError::invalid("Unsupported reset mode.")),
    };
    git.run(repo, &["reset", flag, sha, "--"]).await?;
    Ok(())
}

/// Mark conflicted files as resolved (stages them).
pub async fn mark_resolved(git: &Git, repo: &Path, paths: &[String]) -> AppResult<()> {
    check_paths(paths)?;
    // Refuse if conflict markers are still present, a common mistake.
    for p in paths {
        if let Ok(content) = std::fs::read(repo.join(p)) {
            let text = String::from_utf8_lossy(&content);
            if text.lines().any(|l| l.starts_with("<<<<<<< ")) && text.lines().any(|l| l.starts_with(">>>>>>> ")) {
                return Err(AppError::new(ErrorKind::Conflict, format!("“{p}” still contains conflict markers.")));
            }
        }
    }
    git.run(repo, &with_paths(vec!["add", "--all"], paths)).await?;
    Ok(())
}

/// Resolve a conflicted file by taking our or their version.
pub async fn checkout_conflict_side(git: &Git, repo: &Path, path: &str, side: &str) -> AppResult<()> {
    validate::relative_path(path)?;
    let flag = match side {
        "ours" => "--ours",
        "theirs" => "--theirs",
        _ => return Err(AppError::invalid("Side must be ours or theirs.")),
    };
    let paths = [path.to_string()];
    let res = git.run(repo, &with_paths(vec!["checkout", flag], &paths)).await;
    match res {
        Ok(_) => {
            git.run(repo, &with_paths(vec!["add", "--all"], &paths)).await?;
        }
        // The chosen side deleted the file: resolve by removing it.
        Err(e) if e.detail.as_deref().unwrap_or("").contains("does not have") => {
            git.run(repo, &with_paths(vec!["rm", "--quiet", "--force"], &paths)).await?;
        }
        Err(e) => return Err(e),
    }
    Ok(())
}

/// Append a pattern to `.gitignore`.
pub fn ignore(repo: &Path, pattern: &str) -> AppResult<()> {
    let pattern = pattern.trim();
    if pattern.is_empty() || pattern.contains('\n') {
        return Err(AppError::invalid("Invalid ignore pattern."));
    }
    let path = repo.join(".gitignore");
    let mut content = std::fs::read_to_string(&path).unwrap_or_default();
    if content.lines().any(|l| l.trim() == pattern) {
        return Ok(());
    }
    if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    content.push_str(pattern);
    content.push('\n');
    std::fs::write(path, content)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_commit_messages() {
        assert_eq!(commit_message("  Fix bug ", None).unwrap(), "Fix bug\n");
        assert_eq!(commit_message("Fix", Some("  details\nmore ")).unwrap(), "Fix\n\ndetails\nmore\n");
        assert_eq!(commit_message("Fix", Some("   ")).unwrap(), "Fix\n");
        assert!(commit_message("   ", Some("body")).is_err());
    }
}
