//! Working-tree status via `git status --porcelain=v2 -z`.

use std::path::Path;

use serde::Serialize;

use super::runner::{Git, RunOptions};
use crate::error::AppResult;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ChangeKind {
    Modified,
    Added,
    Deleted,
    Renamed,
    Copied,
    TypeChanged,
    Untracked,
    Conflicted,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    pub old_path: Option<String>,
    /// Index (staged) status letter, `.` when unchanged.
    pub index_status: String,
    /// Worktree (unstaged) status letter, `.` when unchanged.
    pub worktree_status: String,
    pub kind: ChangeKind,
    pub staged: bool,
    pub unstaged: bool,
    /// Two-letter conflict code (`UU`, `AA`, `DU`, …) for unmerged paths.
    pub conflict: Option<String>,
    pub submodule: bool,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StatusSummary {
    /// Current branch name; `None` when HEAD is detached.
    pub branch: Option<String>,
    /// Commit HEAD points to; `None` for an unborn branch.
    pub head_oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<FileChange>,
}

pub async fn status(git: &Git, repo: &Path) -> AppResult<StatusSummary> {
    let out = git
        .run_with(
            repo,
            &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--find-renames"],
            RunOptions { no_optional_locks: true, ..Default::default() },
        )
        .await?;
    Ok(parse_status(&out.stdout))
}

fn letter(c: char) -> String {
    c.to_string()
}

fn kind_for(x: char, y: char) -> ChangeKind {
    if x == 'R' || y == 'R' {
        ChangeKind::Renamed
    } else if x == 'C' || y == 'C' {
        ChangeKind::Copied
    } else if x == 'A' {
        ChangeKind::Added
    } else if x == 'D' || y == 'D' {
        ChangeKind::Deleted
    } else if x == 'T' || y == 'T' {
        ChangeKind::TypeChanged
    } else {
        ChangeKind::Modified
    }
}

pub fn parse_status(raw: &[u8]) -> StatusSummary {
    let mut summary = StatusSummary::default();
    let text = String::from_utf8_lossy(raw);
    let mut tokens = text.split('\0').peekable();

    while let Some(token) = tokens.next() {
        if token.is_empty() {
            continue;
        }
        if let Some(header) = token.strip_prefix("# ") {
            parse_header(header, &mut summary);
            continue;
        }
        let mut chars = token.chars();
        let entry_type = chars.next().unwrap_or(' ');
        match entry_type {
            '1' => {
                let parts: Vec<&str> = token.splitn(9, ' ').collect();
                if parts.len() < 9 {
                    continue;
                }
                summary.files.push(ordinary(parts[1], parts[2], parts[8], None));
            }
            '2' => {
                let parts: Vec<&str> = token.splitn(10, ' ').collect();
                if parts.len() < 10 {
                    continue;
                }
                let orig = tokens.next().map(str::to_string);
                summary.files.push(ordinary(parts[1], parts[2], parts[9], orig));
            }
            'u' => {
                let parts: Vec<&str> = token.splitn(11, ' ').collect();
                if parts.len() < 11 {
                    continue;
                }
                let xy = parts[1];
                summary.files.push(FileChange {
                    path: parts[10].to_string(),
                    old_path: None,
                    index_status: xy.chars().next().map(letter).unwrap_or_default(),
                    worktree_status: xy.chars().nth(1).map(letter).unwrap_or_default(),
                    kind: ChangeKind::Conflicted,
                    staged: false,
                    unstaged: true,
                    conflict: Some(xy.to_string()),
                    submodule: parts[2].starts_with('S'),
                });
            }
            '?' => {
                let path = token.get(2..).unwrap_or("").to_string();
                summary.files.push(FileChange {
                    submodule: path.ends_with('/'),
                    path,
                    old_path: None,
                    index_status: ".".into(),
                    worktree_status: "?".into(),
                    kind: ChangeKind::Untracked,
                    staged: false,
                    unstaged: true,
                    conflict: None,
                });
            }
            _ => {}
        }
    }
    summary
}

fn ordinary(xy: &str, sub: &str, path: &str, orig: Option<String>) -> FileChange {
    let mut c = xy.chars();
    let x = c.next().unwrap_or('.');
    let y = c.next().unwrap_or('.');
    FileChange {
        path: path.to_string(),
        old_path: orig,
        index_status: letter(x),
        worktree_status: letter(y),
        kind: kind_for(x, y),
        staged: x != '.',
        unstaged: y != '.',
        conflict: None,
        submodule: sub.starts_with('S'),
    }
}

fn parse_header(header: &str, s: &mut StatusSummary) {
    let (key, value) = header.split_once(' ').unwrap_or((header, ""));
    match key {
        "branch.oid" => {
            s.head_oid = if value == "(initial)" { None } else { Some(value.to_string()) };
        }
        "branch.head" => {
            s.branch = if value == "(detached)" { None } else { Some(value.to_string()) };
        }
        "branch.upstream" => s.upstream = Some(value.to_string()),
        "branch.ab" => {
            for part in value.split_whitespace() {
                if let Some(a) = part.strip_prefix('+') {
                    s.ahead = a.parse().unwrap_or(0);
                } else if let Some(b) = part.strip_prefix('-') {
                    s.behind = b.parse().unwrap_or(0);
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_headers_and_entries() {
        let raw = b"# branch.oid 1234567890abcdef\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -1\0\
1 .M N... 100644 100644 100644 aaa bbb src/main.rs\0\
1 A. N... 000000 100644 100644 000 ccc new file.txt\0\
1 MM N... 100644 100644 100644 aaa bbb both.txt\0\
1 D. N... 100644 000000 000000 aaa 000 gone.txt\0\
2 R. N... 100644 100644 100644 aaa bbb R100 renamed.txt\0original.txt\0\
u UU N... 100644 100644 100644 100644 a b c conflict.txt\0\
? untracked dir/file.md\0";
        let s = parse_status(raw);
        assert_eq!(s.branch.as_deref(), Some("main"));
        assert_eq!(s.head_oid.as_deref(), Some("1234567890abcdef"));
        assert_eq!(s.upstream.as_deref(), Some("origin/main"));
        assert_eq!((s.ahead, s.behind), (2, 1));
        assert_eq!(s.files.len(), 7);

        let m = &s.files[0];
        assert_eq!(m.path, "src/main.rs");
        assert_eq!(m.kind, ChangeKind::Modified);
        assert!(!m.staged && m.unstaged);

        let a = &s.files[1];
        assert_eq!(a.path, "new file.txt");
        assert_eq!(a.kind, ChangeKind::Added);
        assert!(a.staged && !a.unstaged);

        assert!(s.files[2].staged && s.files[2].unstaged);
        assert_eq!(s.files[3].kind, ChangeKind::Deleted);

        let r = &s.files[4];
        assert_eq!(r.kind, ChangeKind::Renamed);
        assert_eq!(r.path, "renamed.txt");
        assert_eq!(r.old_path.as_deref(), Some("original.txt"));

        let u = &s.files[5];
        assert_eq!(u.kind, ChangeKind::Conflicted);
        assert_eq!(u.conflict.as_deref(), Some("UU"));

        let q = &s.files[6];
        assert_eq!(q.kind, ChangeKind::Untracked);
        assert_eq!(q.path, "untracked dir/file.md");
    }

    #[test]
    fn initial_and_detached() {
        let s = parse_status(b"# branch.oid (initial)\0# branch.head (detached)\0");
        assert!(s.head_oid.is_none());
        assert!(s.branch.is_none());
        assert!(s.files.is_empty());
    }
}
