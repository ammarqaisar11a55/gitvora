//! Unified diff generation and parsing.

use std::path::Path;

use serde::Serialize;

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::AppResult;

/// Diffs bigger than this are not rendered unless the user asks for them.
pub const DEFAULT_MAX_DIFF_BYTES: usize = 3 * 1024 * 1024;
pub const DEFAULT_MAX_DIFF_LINES: usize = 25_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DiffLineKind {
    Context,
    Add,
    Delete,
    /// "\ No newline at end of file" marker belonging to the previous line.
    NoNewline,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub content: String,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub header: String,
    pub old_start: u32,
    pub old_count: u32,
    pub new_start: u32,
    pub new_count: u32,
    pub section: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DiffFileStatus {
    Added,
    Deleted,
    Modified,
    Renamed,
    Copied,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub old_path: Option<String>,
    pub new_path: Option<String>,
    pub status: DiffFileStatus,
    pub binary: bool,
    pub old_mode: Option<String>,
    pub new_mode: Option<String>,
    pub similarity: Option<u8>,
    pub hunks: Vec<DiffHunk>,
    pub additions: u32,
    pub deletions: u32,
    /// The diff exceeded the size limit and hunks were omitted.
    pub too_large: bool,
}

impl FileDiff {
    fn empty() -> Self {
        Self {
            old_path: None,
            new_path: None,
            status: DiffFileStatus::Modified,
            binary: false,
            old_mode: None,
            new_mode: None,
            similarity: None,
            hunks: Vec::new(),
            additions: 0,
            deletions: 0,
            too_large: false,
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct DiffOptions {
    pub ignore_whitespace: bool,
    /// Render even if larger than the default limit.
    pub force: bool,
}

fn base_args(opts: DiffOptions) -> Vec<&'static str> {
    let mut a = vec!["--no-color", "--no-ext-diff", "--patch", "--find-renames"];
    if opts.ignore_whitespace {
        a.push("--ignore-all-space");
    }
    a
}

/// Which side of the working copy to diff.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkingSide {
    /// Worktree vs index (unstaged changes).
    Unstaged,
    /// Index vs HEAD (staged changes).
    Staged,
    /// Untracked file: everything is an addition.
    Untracked,
    /// Conflicted file: worktree (with markers) vs HEAD.
    Conflicted,
}

pub async fn working_file_diff(
    git: &Git,
    repo: &Path,
    path: &str,
    old_path: Option<&str>,
    side: WorkingSide,
    opts: DiffOptions,
) -> AppResult<FileDiff> {
    validate::relative_path(path)?;
    if let Some(o) = old_path {
        validate::relative_path(o)?;
    }
    let mut args: Vec<&str> = vec!["diff"];
    args.extend(base_args(opts));
    let mut ok_codes = vec![];
    match side {
        WorkingSide::Unstaged => {
            args.push("--");
            args.push(path);
        }
        WorkingSide::Staged => {
            args.push("--cached");
            args.push("--");
            args.push(path);
            if let Some(o) = old_path {
                args.push(o);
            }
        }
        WorkingSide::Untracked => {
            args.push("--no-index");
            args.push("--");
            args.push("/dev/null");
            args.push(path);
            ok_codes.push(1);
        }
        WorkingSide::Conflicted => {
            args.push("HEAD");
            args.push("--");
            args.push(path);
        }
    }
    let out = git.run_with(repo, &args, RunOptions { ok_codes, ..Default::default() }).await?;
    Ok(first_or_empty(parse_diff(&out.stdout, limits(opts)), path, side))
}

pub async fn commit_file_diff(
    git: &Git,
    repo: &Path,
    sha: &str,
    path: &str,
    old_path: Option<&str>,
    opts: DiffOptions,
) -> AppResult<FileDiff> {
    validate::revision(sha)?;
    validate::relative_path(path)?;
    let mut args: Vec<&str> = vec!["show", "--format=", "--diff-merges=first-parent"];
    args.extend(base_args(opts));
    args.push(sha);
    args.push("--");
    args.push(path);
    if let Some(o) = old_path {
        validate::relative_path(o)?;
        args.push(o);
    }
    let out = git.run(repo, &args).await?;
    Ok(first_or_empty(parse_diff(&out.stdout, limits(opts)), path, WorkingSide::Unstaged))
}

/// Diff between two revisions for one file (used for branch comparison).
pub async fn range_file_diff(
    git: &Git,
    repo: &Path,
    from: &str,
    to: &str,
    path: &str,
    old_path: Option<&str>,
    opts: DiffOptions,
) -> AppResult<FileDiff> {
    validate::revision(from)?;
    validate::revision(to)?;
    validate::relative_path(path)?;
    let range = format!("{from}...{to}");
    let mut args: Vec<&str> = vec!["diff"];
    args.extend(base_args(opts));
    args.push(&range);
    args.push("--");
    args.push(path);
    if let Some(o) = old_path {
        validate::relative_path(o)?;
        args.push(o);
    }
    let out = git.run(repo, &args).await?;
    Ok(first_or_empty(parse_diff(&out.stdout, limits(opts)), path, WorkingSide::Unstaged))
}

fn limits(opts: DiffOptions) -> Option<(usize, usize)> {
    if opts.force {
        None
    } else {
        Some((DEFAULT_MAX_DIFF_BYTES, DEFAULT_MAX_DIFF_LINES))
    }
}

fn first_or_empty(mut files: Vec<FileDiff>, path: &str, side: WorkingSide) -> FileDiff {
    if files.is_empty() {
        let mut d = FileDiff::empty();
        d.old_path = Some(path.to_string());
        d.new_path = Some(path.to_string());
        if side == WorkingSide::Untracked {
            d.status = DiffFileStatus::Added;
            d.old_path = None;
        }
        d
    } else {
        files.remove(0)
    }
}

/// Undo git's C-style quoting of paths (`"a/sp\303\251cial"`).
pub fn unquote_path(s: &str) -> String {
    let s = s.trim_end_matches('\t');
    if !(s.starts_with('"') && s.ends_with('"') && s.len() >= 2) {
        return s.to_string();
    }
    let inner = &s.as_bytes()[1..s.len() - 1];
    let mut out = Vec::with_capacity(inner.len());
    let mut i = 0;
    while i < inner.len() {
        let b = inner[i];
        if b == b'\\' && i + 1 < inner.len() {
            let n = inner[i + 1];
            match n {
                b'n' => out.push(b'\n'),
                b't' => out.push(b'\t'),
                b'r' => out.push(b'\r'),
                b'"' => out.push(b'"'),
                b'\\' => out.push(b'\\'),
                b'a' => out.push(7),
                b'b' => out.push(8),
                b'f' => out.push(12),
                b'v' => out.push(11),
                b'0'..=b'7' if i + 3 < inner.len() + 1 => {
                    let oct = std::str::from_utf8(&inner[i + 1..(i + 4).min(inner.len())]).unwrap_or("0");
                    out.push(u8::from_str_radix(oct, 8).unwrap_or(b'?'));
                    i += 4;
                    continue;
                }
                other => out.push(other),
            }
            i += 2;
        } else {
            out.push(b);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn strip_prefix_path(p: &str) -> Option<String> {
    let p = unquote_path(p.trim());
    if p == "/dev/null" {
        return None;
    }
    Some(p.strip_prefix("a/").or_else(|| p.strip_prefix("b/")).unwrap_or(&p).to_string())
}

fn parse_range(s: &str) -> (u32, u32) {
    let s = s.trim_start_matches(['-', '+']);
    match s.split_once(',') {
        Some((a, b)) => (a.parse().unwrap_or(0), b.parse().unwrap_or(0)),
        None => (s.parse().unwrap_or(0), 1),
    }
}

fn parse_hunk_header(line: &str) -> Option<DiffHunk> {
    // @@ -a,b +c,d @@ section
    let rest = line.strip_prefix("@@ ")?;
    let end = rest.find(" @@")?;
    let ranges = &rest[..end];
    let section = rest[end + 3..].trim().to_string();
    let mut it = ranges.split_whitespace();
    let (old_start, old_count) = parse_range(it.next()?);
    let (new_start, new_count) = parse_range(it.next()?);
    Some(DiffHunk { header: line.to_string(), old_start, old_count, new_start, new_count, section, lines: Vec::new() })
}

/// Parse the output of `git diff` / `git show` into structured file diffs.
/// `limits` is `(max_bytes, max_lines)` per file; `None` disables the limit.
pub fn parse_diff(raw: &[u8], limits: Option<(usize, usize)>) -> Vec<FileDiff> {
    let text = String::from_utf8_lossy(raw);
    let mut files: Vec<FileDiff> = Vec::new();
    let mut cur: Option<FileDiff> = None;
    let mut hunk: Option<DiffHunk> = None;
    let (mut old_no, mut new_no) = (0u32, 0u32);
    let (mut rem_old, mut rem_new) = (0u32, 0u32);
    let mut bytes_in_file = 0usize;
    let mut lines_in_file = 0usize;

    fn flush_hunk(cur: &mut Option<FileDiff>, hunk: &mut Option<DiffHunk>) {
        if let (Some(f), Some(h)) = (cur.as_mut(), hunk.take()) {
            if !f.too_large {
                f.hunks.push(h);
            }
        }
    }

    for line in text.split('\n') {
        if line.starts_with("diff --git ") || line.starts_with("diff --cc ") || line.starts_with("diff --combined ") {
            flush_hunk(&mut cur, &mut hunk);
            if let Some(f) = cur.take() {
                files.push(f);
            }
            let mut f = FileDiff::empty();
            // Fallback paths from the header; refined by ---/+++ and rename lines.
            if let Some(rest) = line.strip_prefix("diff --git ") {
                if let Some(idx) = rest.find(" b/") {
                    f.old_path = strip_prefix_path(&rest[..idx]);
                    f.new_path = strip_prefix_path(&rest[idx + 1..]);
                } else if let Some(stripped) = rest.strip_prefix('"') {
                    // Quoted paths: "a/x" "b/y"
                    if let Some(idx) = stripped.find("\" ") {
                        f.old_path = strip_prefix_path(&rest[..idx + 2]);
                        f.new_path = strip_prefix_path(&rest[idx + 3..]);
                    }
                }
            }
            bytes_in_file = 0;
            lines_in_file = 0;
            cur = Some(f);
            continue;
        }
        let Some(f) = cur.as_mut() else { continue };

        if let Some(h) = hunk.as_mut() {
            let first = line.as_bytes().first().copied();
            let in_body = rem_old > 0 || rem_new > 0;
            let kind = match first {
                Some(b'\\') => Some(DiffLineKind::NoNewline),
                _ if !in_body => None,
                Some(b'+') if rem_new > 0 => Some(DiffLineKind::Add),
                Some(b'-') if rem_old > 0 => Some(DiffLineKind::Delete),
                // Some tools strip the leading space of empty context lines.
                Some(b' ') | None => Some(DiffLineKind::Context),
                _ => None,
            };
            if let Some(kind) = kind {
                let content = match kind {
                    DiffLineKind::NoNewline => line,
                    _ => line.get(1..).unwrap_or(""),
                };
                bytes_in_file += line.len();
                lines_in_file += 1;
                if let Some((max_b, max_l)) = limits {
                    if bytes_in_file > max_b || lines_in_file > max_l {
                        f.too_large = true;
                    }
                }
                let content = content.strip_suffix('\r').unwrap_or(content).to_string();
                let (o, n) = match kind {
                    DiffLineKind::Context => {
                        old_no += 1;
                        new_no += 1;
                        rem_old = rem_old.saturating_sub(1);
                        rem_new = rem_new.saturating_sub(1);
                        (Some(old_no - 1), Some(new_no - 1))
                    }
                    DiffLineKind::Add => {
                        f.additions += 1;
                        new_no += 1;
                        rem_new -= 1;
                        (None, Some(new_no - 1))
                    }
                    DiffLineKind::Delete => {
                        f.deletions += 1;
                        old_no += 1;
                        rem_old -= 1;
                        (Some(old_no - 1), None)
                    }
                    DiffLineKind::NoNewline => (None, None),
                };
                if !f.too_large {
                    h.lines.push(DiffLine { kind, content, old_line: o, new_line: n });
                }
                continue;
            }
        }

        if line.starts_with("@@ ") {
            flush_hunk(&mut cur, &mut hunk);
            if let Some(h) = parse_hunk_header(line) {
                old_no = h.old_start;
                new_no = h.new_start;
                rem_old = h.old_count;
                rem_new = h.new_count;
                hunk = Some(h);
            }
            continue;
        }
        if hunk.is_some() && (rem_old > 0 || rem_new > 0) {
            continue;
        }
        if let Some(m) = line.strip_prefix("new file mode ") {
            f.status = DiffFileStatus::Added;
            f.new_mode = Some(m.trim().to_string());
            f.old_path = None;
        } else if let Some(m) = line.strip_prefix("deleted file mode ") {
            f.status = DiffFileStatus::Deleted;
            f.old_mode = Some(m.trim().to_string());
            f.new_path = None;
        } else if let Some(m) = line.strip_prefix("old mode ") {
            f.old_mode = Some(m.trim().to_string());
        } else if let Some(m) = line.strip_prefix("new mode ") {
            f.new_mode = Some(m.trim().to_string());
        } else if let Some(p) = line.strip_prefix("rename from ") {
            f.status = DiffFileStatus::Renamed;
            f.old_path = Some(unquote_path(p));
        } else if let Some(p) = line.strip_prefix("rename to ") {
            f.status = DiffFileStatus::Renamed;
            f.new_path = Some(unquote_path(p));
        } else if let Some(p) = line.strip_prefix("copy from ") {
            f.status = DiffFileStatus::Copied;
            f.old_path = Some(unquote_path(p));
        } else if let Some(p) = line.strip_prefix("copy to ") {
            f.status = DiffFileStatus::Copied;
            f.new_path = Some(unquote_path(p));
        } else if let Some(s) = line.strip_prefix("similarity index ").or_else(|| line.strip_prefix("dissimilarity index ")) {
            f.similarity = s.trim_end_matches('%').parse().ok();
        } else if line.starts_with("Binary files ") || line.starts_with("GIT binary patch") {
            f.binary = true;
        } else if let Some(p) = line.strip_prefix("--- ") {
            let p = strip_prefix_path(p);
            if p.is_none() {
                f.status = DiffFileStatus::Added;
            }
            f.old_path = p;
        } else if let Some(p) = line.strip_prefix("+++ ") {
            let p = strip_prefix_path(p);
            if p.is_none() {
                f.status = DiffFileStatus::Deleted;
            }
            f.new_path = p;
        }
    }
    flush_hunk(&mut cur, &mut hunk);
    if let Some(f) = cur.take() {
        files.push(f);
    }
    for f in &mut files {
        if f.too_large {
            f.hunks.clear();
        }
    }
    files
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIMPLE: &str = "diff --git a/src/lib.rs b/src/lib.rs
index 83db48f..bf269f4 100644
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -1,4 +1,5 @@ fn main()
 line one
-line two
+line 2
+line 2.5
 line three

";

    #[test]
    fn parses_simple_modification() {
        let files = parse_diff(SIMPLE.as_bytes(), None);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert_eq!(f.status, DiffFileStatus::Modified);
        assert_eq!(f.old_path.as_deref(), Some("src/lib.rs"));
        assert_eq!(f.new_path.as_deref(), Some("src/lib.rs"));
        assert_eq!((f.additions, f.deletions), (2, 1));
        let h = &f.hunks[0];
        assert_eq!((h.old_start, h.old_count, h.new_start, h.new_count), (1, 4, 1, 5));
        assert_eq!(h.section, "fn main()");
        assert_eq!(h.lines.len(), 6);
        assert_eq!(h.lines[0].old_line, Some(1));
        assert_eq!(h.lines[1].kind, DiffLineKind::Delete);
        assert_eq!(h.lines[1].old_line, Some(2));
        assert_eq!(h.lines[2].new_line, Some(2));
        assert_eq!(h.lines[3].new_line, Some(3));
        assert_eq!(h.lines[4].old_line, Some(3));
        assert_eq!(h.lines[4].new_line, Some(4));
        // Empty context line keeps its numbering.
        assert_eq!(h.lines[5].content, "");
        assert_eq!(h.lines[5].new_line, Some(5));
    }

    #[test]
    fn parses_new_deleted_renamed_binary() {
        let raw = "diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..e69de29
--- /dev/null
+++ b/new.txt
@@ -0,0 +1 @@
+hello
\\ No newline at end of file
diff --git a/old.txt b/old.txt
deleted file mode 100644
index e69de29..0000000
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/a.txt b/b.txt
similarity index 100%
rename from a.txt
rename to b.txt
diff --git a/img.png b/img.png
index 1..2 100644
Binary files a/img.png and b/img.png differ
";
        let files = parse_diff(raw.as_bytes(), None);
        assert_eq!(files.len(), 4);
        assert_eq!(files[0].status, DiffFileStatus::Added);
        assert_eq!(files[0].old_path, None);
        assert_eq!(files[0].hunks[0].lines[1].kind, DiffLineKind::NoNewline);
        assert_eq!(files[1].status, DiffFileStatus::Deleted);
        assert_eq!(files[1].new_path, None);
        assert_eq!(files[2].status, DiffFileStatus::Renamed);
        assert_eq!(files[2].old_path.as_deref(), Some("a.txt"));
        assert_eq!(files[2].new_path.as_deref(), Some("b.txt"));
        assert_eq!(files[2].similarity, Some(100));
        assert!(files[3].binary);
    }

    #[test]
    fn respects_size_limits() {
        let files = parse_diff(SIMPLE.as_bytes(), Some((10, 1000)));
        assert!(files[0].too_large);
        assert!(files[0].hunks.is_empty());
    }

    #[test]
    fn unquotes_paths() {
        assert_eq!(unquote_path("\"a/sp\\303\\251cial.txt\""), "a/spécial.txt");
        assert_eq!(unquote_path("\"a/tab\\there\""), "a/tab\there");
        assert_eq!(unquote_path("plain.txt"), "plain.txt");
    }

    #[test]
    fn diff_lines_starting_with_header_like_text() {
        let raw = "diff --git a/x b/x
--- a/x
+++ b/x
@@ -1,2 +1,2 @@
---- not a header
+++++ also not a header
 ctx
";
        let f = &parse_diff(raw.as_bytes(), None)[0];
        assert_eq!(f.hunks[0].lines[0].kind, DiffLineKind::Delete);
        assert_eq!(f.hunks[0].lines[0].content, "--- not a header");
        assert_eq!(f.hunks[0].lines[1].kind, DiffLineKind::Add);
        assert_eq!(f.old_path.as_deref(), Some("x"));
    }
}
