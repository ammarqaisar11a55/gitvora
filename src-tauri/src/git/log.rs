//! Commit history and per-commit file listings.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::AppResult;

const FIELD: char = '\u{0}';
const RECORD: char = '\u{1e}';
const LOG_FORMAT: &str = "--format=%x1e%H%x00%h%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%s%x00%b%x00%D";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub sha: String,
    pub short_sha: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    /// Unix seconds.
    pub author_date: i64,
    pub committer_name: String,
    pub committer_email: String,
    pub committer_date: i64,
    pub summary: String,
    pub body: String,
    /// Ref names pointing at this commit (`HEAD -> main`, `origin/main`, `tag: v1`).
    pub refs: Vec<String>,
}

pub fn parse_log(raw: &[u8]) -> Vec<Commit> {
    let text = String::from_utf8_lossy(raw);
    text.split(RECORD)
        .filter(|r| !r.trim().is_empty())
        .filter_map(|record| {
            let f: Vec<&str> = record.splitn(12, FIELD).collect();
            if f.len() < 12 {
                return None;
            }
            Some(Commit {
                sha: f[0].trim().to_string(),
                short_sha: f[1].to_string(),
                parents: f[2].split_whitespace().map(String::from).collect(),
                author_name: f[3].to_string(),
                author_email: f[4].to_string(),
                author_date: f[5].parse().unwrap_or(0),
                committer_name: f[6].to_string(),
                committer_email: f[7].to_string(),
                committer_date: f[8].parse().unwrap_or(0),
                summary: f[9].to_string(),
                body: f[10].trim_end().to_string(),
                refs: f[11].trim().split(", ").map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect(),
            })
        })
        .collect()
}

/// Paginated history for `rev` (defaults to HEAD).
pub async fn log(
    git: &Git,
    repo: &Path,
    rev: Option<&str>,
    skip: usize,
    limit: usize,
    path: Option<&str>,
    search: Option<&str>,
) -> AppResult<Vec<Commit>> {
    let rev = rev.unwrap_or("HEAD");
    validate::revision_or_range(rev)?;
    let skip_s = format!("--skip={skip}");
    let limit_s = format!("--max-count={}", limit.clamp(1, 1000));
    let grep;
    let mut args = vec!["log", LOG_FORMAT, "--date-order", &skip_s, &limit_s];
    if let Some(q) = search.filter(|q| !q.trim().is_empty()) {
        grep = format!("--grep={}", q.trim());
        args.push("--regexp-ignore-case");
        args.push("--fixed-strings");
        args.push(&grep);
    }
    args.push(rev);
    args.push("--");
    if let Some(p) = path {
        validate::relative_path(p)?;
        args.push(p);
    }
    // An unborn branch has no HEAD yet: report an empty history.
    let out = git.run_with(repo, &args, RunOptions { ok_codes: vec![128], ..Default::default() }).await?;
    if out.code != 0 {
        if out.stderr.contains("does not have any commits")
            || out.stderr.contains("unknown revision")
            || out.stderr.contains("bad revision")
        {
            return Ok(vec![]);
        }
        return Err(super::runner::classify_error(&args, &out));
    }
    Ok(parse_log(&out.stdout))
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    pub path: String,
    pub old_path: Option<String>,
    /// Single-letter status: A, M, D, R, C, T.
    pub status: String,
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
    pub binary: bool,
}

fn parse_name_status(raw: &str) -> Vec<CommitFile> {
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
    files
}

/// Parses `--numstat -z` output into `path -> (additions, deletions)`; `None` means binary.
fn parse_numstat(raw: &str) -> HashMap<String, Option<(u32, u32)>> {
    let mut map = HashMap::new();
    let mut it = raw.split('\0');
    while let Some(entry) = it.next() {
        if entry.is_empty() {
            continue;
        }
        let mut parts = entry.splitn(3, '\t');
        let a = parts.next().unwrap_or("-");
        let d = parts.next().unwrap_or("-");
        let mut path = parts.next().unwrap_or("").to_string();
        if path.is_empty() {
            // Rename: path is empty, followed by old and new paths.
            let _old = it.next();
            path = it.next().unwrap_or_default().to_string();
        }
        let stat = match (a.parse::<u32>(), d.parse::<u32>()) {
            (Ok(a), Ok(d)) => Some((a, d)),
            _ => None,
        };
        map.insert(path, stat);
    }
    map
}

fn merge_stats(mut files: Vec<CommitFile>, stats: HashMap<String, Option<(u32, u32)>>) -> Vec<CommitFile> {
    for f in &mut files {
        match stats.get(&f.path) {
            Some(Some((a, d))) => {
                f.additions = Some(*a);
                f.deletions = Some(*d);
            }
            Some(None) => f.binary = true,
            None => {}
        }
    }
    files
}

/// Files changed by a commit (compared with its first parent).
pub async fn commit_files(git: &Git, repo: &Path, sha: &str) -> AppResult<Vec<CommitFile>> {
    validate::revision(sha)?;
    let base = ["show", "--format=", "--diff-merges=first-parent", "-z", "--find-renames", "--no-ext-diff"];
    let mut ns_args = base.to_vec();
    ns_args.extend(["--name-status", sha, "--"]);
    let mut num_args = base.to_vec();
    num_args.extend(["--numstat", sha, "--"]);
    let (ns, num) = tokio::try_join!(git.run_text(repo, &ns_args), git.run_text(repo, &num_args))?;
    Ok(merge_stats(parse_name_status(&ns), parse_numstat(&num)))
}

/// Files that differ between two revisions (`from...to`, merge-base comparison).
pub async fn range_files(git: &Git, repo: &Path, from: &str, to: &str) -> AppResult<Vec<CommitFile>> {
    validate::revision(from)?;
    validate::revision(to)?;
    let range = format!("{from}...{to}");
    let base = ["diff", "-z", "--find-renames", "--no-ext-diff"];
    let mut ns_args = base.to_vec();
    ns_args.extend(["--name-status", &range, "--"]);
    let mut num_args = base.to_vec();
    num_args.extend(["--numstat", &range, "--"]);
    let (ns, num) = tokio::try_join!(git.run_text(repo, &ns_args), git.run_text(repo, &num_args))?;
    Ok(merge_stats(parse_name_status(&ns), parse_numstat(&num)))
}

/// Shas reachable from `include` but not from `exclude` (e.g. unpushed commits).
pub async fn rev_list(git: &Git, repo: &Path, include: &str, exclude: &str, limit: usize) -> AppResult<Vec<String>> {
    validate::revision(include)?;
    validate::revision(exclude)?;
    let range = format!("{exclude}..{include}");
    let max = format!("--max-count={limit}");
    let out =
        git.run_with(repo, &["rev-list", &max, &range, "--"], RunOptions { ok_codes: vec![128], ..Default::default() }).await?;
    if out.code != 0 {
        return Ok(vec![]);
    }
    Ok(out.stdout_str().lines().map(String::from).collect())
}

/// Count of commits `a..b` in each direction: (ahead of b, behind b) for a.
pub async fn ahead_behind(git: &Git, repo: &Path, a: &str, b: &str) -> AppResult<(u32, u32)> {
    validate::revision(a)?;
    validate::revision(b)?;
    let range = format!("{a}...{b}");
    let out = git.run_text(repo, &["rev-list", "--left-right", "--count", &range, "--"]).await?;
    let mut it = out.split_whitespace();
    let ahead = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let behind = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    Ok((ahead, behind))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_log_records() {
        let raw = "\u{1e}aaaa\u{0}aa\u{0}p1 p2\u{0}Ann\u{0}ann@x\u{0}100\u{0}Cy\u{0}cy@x\u{0}200\u{0}Merge stuff\u{0}Body line\n\nmore\n\u{0}HEAD -> main, origin/main, tag: v1\n\
\u{1e}bbbb\u{0}bb\u{0}\u{0}Bo\u{0}bo@x\u{0}50\u{0}Bo\u{0}bo@x\u{0}50\u{0}Initial\u{0}\u{0}\n";
        let commits = parse_log(raw.as_bytes());
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].parents, vec!["p1", "p2"]);
        assert_eq!(commits[0].body, "Body line\n\nmore");
        assert_eq!(commits[0].refs, vec!["HEAD -> main", "origin/main", "tag: v1"]);
        assert_eq!(commits[0].author_date, 100);
        assert!(commits[1].parents.is_empty());
        assert!(commits[1].refs.is_empty());
        assert_eq!(commits[1].summary, "Initial");
    }

    #[test]
    fn parses_name_status_and_numstat() {
        let ns = "M\0src/a.rs\0R100\0old.txt\0new.txt\0A\0img.png\0";
        let num = "3\t1\tsrc/a.rs\0".to_string() + "0\t0\t\0old.txt\0new.txt\0-\t-\timg.png\0";
        let files = merge_stats(parse_name_status(ns), parse_numstat(&num));
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].additions, Some(3));
        assert_eq!(files[1].status, "R");
        assert_eq!(files[1].old_path.as_deref(), Some("old.txt"));
        assert_eq!(files[1].additions, Some(0));
        assert!(files[2].binary);
    }
}
