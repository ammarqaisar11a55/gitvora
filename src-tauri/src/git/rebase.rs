//! Rebasing: onto another branch, and interactive history editing
//! (reorder, squash, fixup, reword, drop).
//!
//! Like GitHub Desktop, we never show git's editor. We write the todo list
//! ourselves and point `GIT_SEQUENCE_EDITOR` at a command that copies it into
//! place. New commit messages are applied with `exec git commit --amend -F`.

use std::collections::HashSet;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::{AppError, AppResult, ErrorKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TodoAction {
    Pick,
    Reword,
    Squash,
    Fixup,
    Drop,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub sha: String,
    pub action: TodoAction,
    /// New message for `reword`, or for the resulting commit of a squash group
    /// (set on the group's first commit). `None` keeps git's default.
    pub message: Option<String>,
}

/// Rebase the current branch onto `upstream`.
pub async fn rebase_onto(git: &Git, repo: &Path, upstream: &str) -> AppResult<()> {
    validate::revision(upstream)?;
    ensure_clean(git, repo).await?;
    git.run(repo, &["rebase", upstream]).await?;
    Ok(())
}

async fn ensure_clean(git: &Git, repo: &Path) -> AppResult<()> {
    let out = git.run_text(repo, &["status", "--porcelain=v1", "--untracked-files=no"]).await?;
    if !out.trim().is_empty() {
        return Err(AppError::new(ErrorKind::LocalChangesOverwritten, "Commit or stash your changes before rewriting history."));
    }
    Ok(())
}

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> AppResult<Self> {
        let mut bytes = [0u8; 8];
        let _ = getrandom(&mut bytes);
        let name =
            format!("gitvora-rebase-{}-{}", std::process::id(), bytes.iter().map(|b| format!("{b:02x}")).collect::<String>());
        let dir = std::env::temp_dir().join(name);
        std::fs::create_dir(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
        }
        Ok(Self(dir))
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn getrandom(buf: &mut [u8]) -> std::io::Result<()> {
    use std::io::Read;
    std::fs::File::open("/dev/urandom")?.read_exact(buf)
}

/// Build the todo file contents. `items` are in execution order (oldest first).
pub fn build_todo(
    git_exe: &str,
    items: &[TodoItem],
    msg_path: &dyn Fn(usize) -> PathBuf,
) -> AppResult<(String, Vec<(PathBuf, String)>)> {
    if items.iter().all(|i| i.action == TodoAction::Drop) {
        return Err(AppError::invalid("At least one commit must be kept."));
    }
    let mut todo = String::new();
    let mut files = Vec::new();
    let mut have_base = false;
    let mut i = 0;
    while i < items.len() {
        let item = &items[i];
        validate::object_id(&item.sha)?;
        match item.action {
            TodoAction::Drop => {
                todo.push_str(&format!("drop {}\n", item.sha));
                i += 1;
            }
            TodoAction::Squash | TodoAction::Fixup if !have_base => {
                return Err(AppError::invalid(
                    "The first kept commit can't be squashed: there is nothing before it to squash into.",
                ));
            }
            TodoAction::Squash | TodoAction::Fixup => {
                // Handled as part of the preceding group.
                return Err(AppError::invalid("Squashed commits must directly follow the commit they are squashed into."));
            }
            TodoAction::Pick | TodoAction::Reword => {
                have_base = true;
                todo.push_str(&format!("pick {}\n", item.sha));
                let mut j = i + 1;
                let mut squashed = false;
                while j < items.len() && matches!(items[j].action, TodoAction::Squash | TodoAction::Fixup | TodoAction::Drop) {
                    let next = &items[j];
                    validate::object_id(&next.sha)?;
                    match next.action {
                        TodoAction::Drop => todo.push_str(&format!("drop {}\n", next.sha)),
                        TodoAction::Squash => {
                            squashed = true;
                            todo.push_str(&format!("squash {}\n", next.sha));
                        }
                        _ => {
                            squashed = true;
                            todo.push_str(&format!("fixup {}\n", next.sha));
                        }
                    }
                    j += 1;
                }
                let wants_message = item.action == TodoAction::Reword || (squashed && item.message.is_some());
                if wants_message {
                    let msg = item.message.clone().unwrap_or_default();
                    if msg.trim().is_empty() {
                        return Err(AppError::invalid("A commit message is required."));
                    }
                    let path = msg_path(files.len());
                    todo.push_str(&format!(
                        "exec {} commit --amend --only --allow-empty --no-verify --cleanup=strip -F {}\n",
                        shell_quote(git_exe),
                        shell_quote(&path.to_string_lossy())
                    ));
                    let mut m = msg.trim().to_string();
                    m.push('\n');
                    files.push((path, m));
                }
                i = j;
            }
        }
    }
    Ok((todo, files))
}

/// Run an interactive rebase that applies `items` (oldest first) to the
/// commits after `items[0]`'s parent.
pub async fn interactive(git: &Git, repo: &Path, items: &[TodoItem]) -> AppResult<()> {
    if items.is_empty() {
        return Err(AppError::invalid("No commits selected."));
    }
    ensure_clean(git, repo).await?;
    if super::repo::operation_state(git, repo).await?.kind != super::repo::OperationKind::None {
        return Err(AppError::invalid("Finish or abort the operation in progress first."));
    }

    // Find the base: the parent of the oldest listed commit, in HEAD's first-parent history.
    let listed: HashSet<&str> = items.iter().map(|i| i.sha.as_str()).collect();
    let history = git.run_text(repo, &["rev-list", "--first-parent", "--parents", "HEAD", "--"]).await?;
    let mut range: Vec<String> = Vec::new();
    let mut base: Option<String> = None;
    for line in history.lines() {
        let mut parts = line.split_whitespace();
        let sha = parts.next().unwrap_or_default().to_string();
        let parents: Vec<&str> = parts.collect();
        if parents.len() > 1 {
            return Err(AppError::invalid(
                "History editing can't include merge commits. Choose a starting point after the last merge.",
            ));
        }
        range.push(sha.clone());
        if range.iter().filter(|s| listed.contains(s.as_str())).count() == listed.len() {
            base = parents.first().map(|p| p.to_string());
            break;
        }
    }
    let covered: HashSet<&str> = range.iter().map(String::as_str).collect();
    if !listed.iter().all(|s| covered.contains(s)) || covered.len() != listed.len() {
        return Err(AppError::invalid("The commits to edit must be a continuous range ending at the current commit."));
    }

    let tmp = TempDir::new()?;
    let dir = tmp.0.clone();
    let (todo, messages) = build_todo(&git.exe().to_string_lossy(), items, &|n| dir.join(format!("message-{n}")))?;
    for (path, msg) in &messages {
        std::fs::write(path, msg)?;
    }
    let todo_path = dir.join("todo");
    std::fs::write(&todo_path, &todo)?;
    log::debug!("interactive rebase todo:\n{todo}");

    let editor = format!("cat {} >", shell_quote(&todo_path.to_string_lossy()));
    let env: Vec<(OsString, OsString)> = vec![("GIT_SEQUENCE_EDITOR".into(), editor.into())];
    let mut args = vec!["rebase", "--interactive", "--no-autosquash"];
    let base_arg;
    match &base {
        Some(b) => {
            base_arg = b.clone();
            args.push(&base_arg);
        }
        None => args.push("--root"),
    }
    let result = git.run_with(repo, &args, RunOptions { env, ..Default::default() }).await;
    // If the rebase stopped (conflict), git still needs the message files for
    // later `exec` steps: keep the directory until the rebase finishes.
    if result.is_err()
        && super::repo::operation_state(git, repo).await.map(|s| s.kind == super::repo::OperationKind::Rebase).unwrap_or(false)
    {
        std::mem::forget(tmp);
    }
    result.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(sha: &str, action: TodoAction, message: Option<&str>) -> TodoItem {
        TodoItem { sha: sha.into(), action, message: message.map(String::from) }
    }

    #[test]
    fn builds_squash_and_reword_todo() {
        let items = vec![
            item("aaaa111", TodoAction::Pick, Some("Combined")),
            item("bbbb222", TodoAction::Squash, None),
            item("cccc333", TodoAction::Drop, None),
            item("dddd444", TodoAction::Reword, Some("New title\n\nBody")),
            item("eeee555", TodoAction::Pick, None),
        ];
        let (todo, files) = build_todo("/usr/bin/git", &items, &|n| PathBuf::from(format!("/t/m{n}"))).unwrap();
        assert_eq!(
            todo,
            "pick aaaa111\nsquash bbbb222\ndrop cccc333\nexec '/usr/bin/git' commit --amend --only --allow-empty --no-verify --cleanup=strip -F '/t/m0'\npick dddd444\nexec '/usr/bin/git' commit --amend --only --allow-empty --no-verify --cleanup=strip -F '/t/m1'\npick eeee555\n"
        );
        assert_eq!(files[0].1, "Combined\n");
        assert_eq!(files[1].1, "New title\n\nBody\n");
    }

    #[test]
    fn rejects_leading_squash_and_all_drop() {
        assert!(build_todo("git", &[item("aaaa111", TodoAction::Squash, None)], &|_| PathBuf::new()).is_err());
        assert!(build_todo("git", &[item("aaaa111", TodoAction::Drop, None)], &|_| PathBuf::new()).is_err());
        assert!(build_todo("git", &[item("aaaa111", TodoAction::Reword, Some("  "))], &|_| PathBuf::new()).is_err());
    }

    #[test]
    fn quotes_shell_arguments() {
        assert_eq!(shell_quote("a'b c"), "'a'\\''b c'");
    }
}
