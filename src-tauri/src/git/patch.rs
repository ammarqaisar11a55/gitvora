//! Partial patches for line / hunk level staging, unstaging and discarding.
//!
//! The approach mirrors GitHub Desktop's patch formatter: take the diff the
//! user is looking at, keep only the selected additions / deletions, turn
//! unselected deletions into context and drop unselected additions, then feed
//! the result to `git apply --unidiff-zero`.

use std::collections::HashSet;
use std::fmt::Write as _;
use std::path::Path;

use serde::Deserialize;

use super::diff::{self, DiffFileStatus, DiffLineKind, DiffOptions, FileDiff, WorkingSide};
use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::{AppError, AppResult};

/// A selected line: (hunk index, line index within the hunk).
pub type LineRef = (usize, usize);

fn hunk_header(old_start: u32, old_count: u32, new_start: u32, new_count: u32) -> String {
    let fmt = |start: u32, count: u32| if count == 1 { format!("{start}") } else { format!("{start},{count}") };
    format!("@@ -{} +{} @@\n", fmt(old_start, old_count), fmt(new_start, new_count))
}

fn file_header(from: Option<&str>, to: Option<&str>) -> String {
    let from = from.map(|p| format!("a/{p}")).unwrap_or_else(|| "/dev/null".into());
    let to = to.map(|p| format!("b/{p}")).unwrap_or_else(|| "/dev/null".into());
    format!("--- {from}\n+++ {to}\n")
}

/// Patch that applies the selected changes of `diff` (forward direction).
/// `new_file` is true for untracked / added files, where unselected additions are skipped.
pub fn format_patch(path: &str, diff: &FileDiff, selected: &HashSet<LineRef>, new_file: bool) -> Option<String> {
    let mut patch = String::new();
    for (hi, hunk) in diff.hunks.iter().enumerate() {
        let mut buf = String::new();
        let (mut old_count, mut new_count) = (0u32, 0u32);
        let mut any = false;
        let mut emitted = false;
        for (li, line) in hunk.lines.iter().enumerate() {
            let sel = selected.contains(&(hi, li));
            emitted = match line.kind {
                DiffLineKind::Context => {
                    let _ = writeln!(buf, " {}", line.content);
                    old_count += 1;
                    new_count += 1;
                    true
                }
                // The marker belongs to the previous line; keep it only if that line was written.
                DiffLineKind::NoNewline => {
                    if emitted {
                        buf.push_str("\\ No newline at end of file\n");
                    }
                    false
                }
                DiffLineKind::Add if sel => {
                    let _ = writeln!(buf, "+{}", line.content);
                    new_count += 1;
                    any = true;
                    true
                }
                DiffLineKind::Delete if sel => {
                    let _ = writeln!(buf, "-{}", line.content);
                    old_count += 1;
                    any = true;
                    true
                }
                // Unselected addition: pretend it was never added.
                DiffLineKind::Add => false,
                // Unselected deletion: the line still exists, keep it as context.
                DiffLineKind::Delete if new_file => false,
                DiffLineKind::Delete => {
                    let _ = writeln!(buf, " {}", line.content);
                    old_count += 1;
                    new_count += 1;
                    true
                }
            };
        }
        if any {
            patch.push_str(&hunk_header(hunk.old_start, old_count, hunk.new_start, new_count));
            patch.push_str(&buf);
        }
    }
    if patch.is_empty() {
        return None;
    }
    let header = if new_file { file_header(None, Some(path)) } else { file_header(Some(path), Some(path)) };
    Some(header + &patch)
}

/// Patch that reverts the selected changes of `diff` when applied to the
/// diff's *new* side (GitHub Desktop's `formatPatchToDiscardChanges`).
pub fn format_reverse_patch(path: &str, diff: &FileDiff, selected: &HashSet<LineRef>) -> Option<String> {
    let mut patch = String::new();
    for (hi, hunk) in diff.hunks.iter().enumerate() {
        let mut buf = String::new();
        let (mut old_count, mut new_count) = (0u32, 0u32);
        let mut any = false;
        let mut emitted = false;
        for (li, line) in hunk.lines.iter().enumerate() {
            let sel = selected.contains(&(hi, li));
            emitted = match line.kind {
                DiffLineKind::Context => {
                    let _ = writeln!(buf, " {}", line.content);
                    old_count += 1;
                    new_count += 1;
                    true
                }
                DiffLineKind::NoNewline => {
                    if emitted {
                        buf.push_str("\\ No newline at end of file\n");
                    }
                    false
                }
                DiffLineKind::Add if sel => {
                    let _ = writeln!(buf, "-{}", line.content);
                    new_count += 1;
                    any = true;
                    true
                }
                DiffLineKind::Delete if sel => {
                    let _ = writeln!(buf, "+{}", line.content);
                    old_count += 1;
                    any = true;
                    true
                }
                // Unselected addition stays: it is context in the target.
                DiffLineKind::Add => {
                    let _ = writeln!(buf, " {}", line.content);
                    old_count += 1;
                    new_count += 1;
                    true
                }
                // Unselected deletion is already gone from the target.
                DiffLineKind::Delete => false,
            };
        }
        if any {
            // The target is the diff's new side, so its line numbers come first.
            patch.push_str(&hunk_header(hunk.new_start, new_count, hunk.old_start, old_count));
            patch.push_str(&buf);
        }
    }
    if patch.is_empty() {
        return None;
    }
    Some(file_header(Some(path), Some(path)) + &patch)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LineAction {
    /// Add the selected lines of the unstaged diff to the index.
    Stage,
    /// Remove the selected lines of the staged diff from the index.
    Unstage,
    /// Revert the selected lines of the unstaged diff in the working tree.
    Discard,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineSelectionRequest {
    pub path: String,
    pub old_path: Option<String>,
    /// `untracked`, `added`, `modified`, … from the status entry.
    pub kind: String,
    pub action: LineAction,
    /// Hunk headers of the diff the selection was made on (stale check).
    pub hunk_headers: Vec<String>,
    pub lines: Vec<LineRef>,
    #[serde(default)]
    pub ignore_whitespace: bool,
}

/// Apply a line selection, re-reading the diff first so the patch always
/// matches what git currently has.
pub async fn apply_selection(git: &Git, repo: &Path, req: &LineSelectionRequest) -> AppResult<()> {
    validate::relative_path(&req.path)?;
    if req.lines.is_empty() {
        return Err(AppError::invalid("No lines selected."));
    }
    let untracked = req.kind == "untracked";
    let side = match req.action {
        LineAction::Unstage => WorkingSide::Staged,
        _ if untracked => WorkingSide::Untracked,
        _ => WorkingSide::Unstaged,
    };
    if untracked && req.action == LineAction::Discard {
        return Err(AppError::invalid(
            "Discarding individual lines of a new file isn't supported. Discard the whole file instead.",
        ));
    }
    let opts = DiffOptions { ignore_whitespace: req.ignore_whitespace, force: true };
    let current = diff::working_file_diff(git, repo, &req.path, req.old_path.as_deref(), side, opts).await?;
    let headers: Vec<&str> = current.hunks.iter().map(|h| h.header.as_str()).collect();
    if headers != req.hunk_headers.iter().map(String::as_str).collect::<Vec<_>>() {
        return Err(AppError::invalid("The file changed since the diff was shown. Review the updated diff and try again."));
    }
    if current.binary {
        return Err(AppError::invalid("Binary files can't be partially staged."));
    }
    let selected: HashSet<LineRef> = req.lines.iter().copied().collect();
    let new_file = untracked || current.status == DiffFileStatus::Added;

    let (patch, args): (Option<String>, Vec<&str>) = match req.action {
        LineAction::Stage => (
            format_patch(&req.path, &current, &selected, new_file),
            vec!["apply", "--cached", "--unidiff-zero", "--whitespace=nowarn", "-"],
        ),
        LineAction::Unstage => (
            format_reverse_patch(&req.path, &current, &selected),
            vec!["apply", "--cached", "--unidiff-zero", "--whitespace=nowarn", "-"],
        ),
        LineAction::Discard => {
            (format_reverse_patch(&req.path, &current, &selected), vec!["apply", "--unidiff-zero", "--whitespace=nowarn", "-"])
        }
    };
    let patch = patch.ok_or_else(|| AppError::invalid("The selection doesn't contain any changes."))?;
    log::debug!("applying partial patch for {}:\n{patch}", req.path);
    git.run_with(repo, &args, RunOptions { stdin: Some(patch.into_bytes()), ..Default::default() }).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::diff::parse_diff;

    const DIFF: &str = "diff --git a/f.txt b/f.txt
--- a/f.txt
+++ b/f.txt
@@ -1,4 +1,4 @@
 one
-two
-three
+TWO
+THREE
 four
";

    fn file() -> FileDiff {
        parse_diff(DIFF.as_bytes(), None).remove(0)
    }

    #[test]
    fn formats_partial_patch() {
        // Select "-two" (1) and "+TWO" (3).
        let sel: HashSet<LineRef> = [(0, 1), (0, 3)].into_iter().collect();
        let p = format_patch("f.txt", &file(), &sel, false).unwrap();
        assert_eq!(p, "--- a/f.txt\n+++ b/f.txt\n@@ -1,4 +1,4 @@\n one\n-two\n three\n+TWO\n four\n");
    }

    #[test]
    fn formats_reverse_patch() {
        let sel: HashSet<LineRef> = [(0, 4)].into_iter().collect(); // "+THREE"
        let p = format_reverse_patch("f.txt", &file(), &sel).unwrap();
        assert_eq!(p, "--- a/f.txt\n+++ b/f.txt\n@@ -1,4 +1,3 @@\n one\n TWO\n-THREE\n four\n");
    }

    #[test]
    fn empty_selection_yields_none() {
        let sel: HashSet<LineRef> = [(0, 0)].into_iter().collect(); // context only
        assert!(format_patch("f.txt", &file(), &sel, false).is_none());
    }
}
