//! Repository discovery, creation, cloning and metadata.

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::{AppError, AppResult, ErrorKind};

/// Resolve the top-level working directory for a path inside a repository.
pub async fn discover(git: &Git, path: &Path) -> AppResult<PathBuf> {
    if !path.is_dir() {
        return Err(AppError::not_found(format!("The folder {} does not exist.", path.display())));
    }
    let out = git
        .run_with(
            path,
            &["rev-parse", "--is-bare-repository", "--show-toplevel"],
            RunOptions { ok_codes: vec![128], ..Default::default() },
        )
        .await?;
    if out.code != 0 {
        return Err(AppError::new(ErrorKind::NotRepository, format!("{} is not a Git repository.", path.display()))
            .with_detail(out.stderr));
    }
    let text = out.stdout_str();
    let mut lines = text.lines();
    if lines.next() == Some("true") {
        return Err(AppError::invalid("Bare repositories have no working tree and cannot be opened."));
    }
    let top = lines.next().unwrap_or("").trim();
    if top.is_empty() {
        return Err(AppError::new(ErrorKind::NotRepository, "Could not determine the repository root."));
    }
    Ok(PathBuf::from(top))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OperationKind {
    None,
    Merge,
    Rebase,
    CherryPick,
    Revert,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OperationState {
    pub kind: OperationKind,
    /// For merges: the branch being merged when known.
    pub merge_head_name: Option<String>,
    /// For rebases: progress (step, total).
    pub rebase_step: Option<(u32, u32)>,
    pub rebase_onto: Option<String>,
}

pub async fn git_dir(git: &Git, repo: &Path) -> AppResult<PathBuf> {
    let p = git.run_text(repo, &["rev-parse", "--absolute-git-dir"]).await?;
    Ok(PathBuf::from(p.trim()))
}

pub async fn operation_state(git: &Git, repo: &Path) -> AppResult<OperationState> {
    let dir = git_dir(git, repo).await?;
    let read = |name: &str| std::fs::read_to_string(dir.join(name)).ok();
    let mut state = OperationState { kind: OperationKind::None, merge_head_name: None, rebase_step: None, rebase_onto: None };
    if dir.join("rebase-merge").is_dir() || dir.join("rebase-apply").is_dir() {
        state.kind = OperationKind::Rebase;
        let base = if dir.join("rebase-merge").is_dir() { "rebase-merge" } else { "rebase-apply" };
        let num = read(&format!("{base}/msgnum")).or_else(|| read(&format!("{base}/next")));
        let end = read(&format!("{base}/end")).or_else(|| read(&format!("{base}/last")));
        if let (Some(n), Some(e)) = (num, end) {
            if let (Ok(n), Ok(e)) = (n.trim().parse(), e.trim().parse()) {
                state.rebase_step = Some((n, e));
            }
        }
        state.rebase_onto = read(&format!("{base}/onto")).map(|s| s.trim().chars().take(12).collect());
    } else if dir.join("MERGE_HEAD").exists() {
        state.kind = OperationKind::Merge;
        state.merge_head_name = read("MERGE_MSG").and_then(|m| {
            let first = m.lines().next()?.to_string();
            // "Merge branch 'feature' into main" / "Merge remote-tracking branch 'origin/x'"
            let start = first.find('\'')?;
            let end = first[start + 1..].find('\'')?;
            Some(first[start + 1..start + 1 + end].to_string())
        });
    } else if dir.join("CHERRY_PICK_HEAD").exists() {
        state.kind = OperationKind::CherryPick;
    } else if dir.join("REVERT_HEAD").exists() {
        state.kind = OperationKind::Revert;
    }
    Ok(state)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Submodule {
    pub path: String,
    pub sha: String,
    /// `upToDate`, `notInitialized`, `modified` (checked-out commit differs) or `conflict`.
    pub state: String,
    pub describe: Option<String>,
}

pub fn parse_submodule_status(raw: &str) -> Vec<Submodule> {
    raw.lines()
        .filter(|l| l.len() > 41)
        .map(|l| {
            let flag = l.chars().next().unwrap_or(' ');
            let rest = &l[1..];
            let (sha, rest) = rest.split_at(rest.find(' ').unwrap_or(rest.len()));
            let rest = rest.trim();
            let (path, describe) = match rest.rfind(" (") {
                Some(i) if rest.ends_with(')') => (&rest[..i], Some(rest[i + 2..rest.len() - 1].to_string())),
                _ => (rest, None),
            };
            Submodule {
                path: path.to_string(),
                sha: sha.to_string(),
                state: match flag {
                    '-' => "notInitialized",
                    '+' => "modified",
                    'U' => "conflict",
                    _ => "upToDate",
                }
                .to_string(),
                describe,
            }
        })
        .collect()
}

pub async fn submodules(git: &Git, repo: &Path) -> AppResult<Vec<Submodule>> {
    if !repo.join(".gitmodules").exists() {
        return Ok(vec![]);
    }
    let out = git
        .run_with(repo, &["submodule", "status", "--recursive"], RunOptions { ok_codes: vec![1, 128], ..Default::default() })
        .await?;
    Ok(parse_submodule_status(&out.stdout_str()))
}

pub async fn update_submodules(git: &Git, repo: &Path, opts: RunOptions) -> AppResult<()> {
    git.run_with(repo, &["submodule", "update", "--init", "--recursive", "--progress"], opts).await?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LfsInfo {
    /// `.gitattributes` declares LFS filters.
    pub used: bool,
    /// `git lfs` is available.
    pub installed: bool,
    pub version: Option<String>,
    pub tracked_files: Option<u32>,
}

pub async fn lfs_info(git: &Git, repo: &Path) -> AppResult<LfsInfo> {
    let used = std::fs::read_to_string(repo.join(".gitattributes")).map(|s| s.contains("filter=lfs")).unwrap_or(false);
    let ver = git
        .run_with(repo, &["lfs", "version"], RunOptions { ok_codes: vec![1, 128], ..Default::default() })
        .await
        .ok()
        .filter(|o| o.code == 0)
        .map(|o| o.stdout_str().trim().to_string());
    let installed = ver.is_some();
    let tracked_files = if used && installed {
        git.run_with(repo, &["lfs", "ls-files", "--name-only"], RunOptions { ok_codes: vec![1, 2], ..Default::default() })
            .await
            .ok()
            .map(|o| o.stdout_str().lines().count() as u32)
    } else {
        None
    };
    Ok(LfsInfo { used, installed, version: ver, tracked_files })
}

pub async fn is_shallow(git: &Git, repo: &Path) -> bool {
    git.run_text(repo, &["rev-parse", "--is-shallow-repository"]).await.map(|s| s.trim() == "true").unwrap_or(false)
}

/// Options for creating a new repository.
pub struct InitOptions<'a> {
    pub parent: &'a Path,
    pub name: &'a str,
    pub default_branch: Option<&'a str>,
    pub description: Option<&'a str>,
    pub readme: bool,
    pub gitignore: Option<&'a str>,
    pub license: Option<&'a str>,
    pub author: Option<&'a str>,
}

/// Initialise a repository inside an existing folder.
pub async fn init_existing(git: &Git, dir: &Path, default_branch: Option<&str>) -> AppResult<()> {
    let mut args = vec!["init"];
    if let Some(b) = default_branch.filter(|b| !b.is_empty()) {
        validate::ref_name(b)?;
        args.push("--initial-branch");
        args.push(b);
    }
    git.run(dir, &args).await?;
    Ok(())
}

/// Create `<parent>/<name>`, initialise it and optionally add starter files + commit.
pub async fn create(git: &Git, opts: InitOptions<'_>) -> AppResult<PathBuf> {
    validate::folder_name(opts.name)?;
    if !opts.parent.is_dir() {
        return Err(AppError::not_found(format!("The folder {} does not exist.", opts.parent.display())));
    }
    let dir = opts.parent.join(opts.name);
    if dir.exists() {
        let non_empty = std::fs::read_dir(&dir).map(|mut d| d.next().is_some()).unwrap_or(true);
        if dir.join(".git").exists() {
            return Err(AppError::invalid(format!("{} is already a Git repository. Add it instead.", dir.display())));
        }
        if non_empty && !dir.is_dir() {
            return Err(AppError::invalid(format!("{} exists and is not a folder.", dir.display())));
        }
    } else {
        std::fs::create_dir_all(&dir)?;
    }
    init_existing(git, &dir, opts.default_branch).await?;

    let mut files: Vec<String> = Vec::new();
    if opts.readme && !dir.join("README.md").exists() {
        let mut readme = format!("# {}\n", opts.name);
        if let Some(d) = opts.description.filter(|d| !d.trim().is_empty()) {
            readme.push_str(&format!("\n{}\n", d.trim()));
        }
        std::fs::write(dir.join("README.md"), readme)?;
        files.push("README.md".into());
    }
    if let Some(t) = opts.gitignore.and_then(super::templates::gitignore) {
        if !dir.join(".gitignore").exists() {
            std::fs::write(dir.join(".gitignore"), t)?;
            files.push(".gitignore".into());
        }
    }
    if let Some(l) = opts.license.and_then(|l| super::templates::license(l, opts.author.unwrap_or("The authors"))) {
        if !dir.join("LICENSE").exists() {
            std::fs::write(dir.join("LICENSE"), l)?;
            files.push("LICENSE".into());
        }
    }
    if !files.is_empty() {
        let mut add = vec!["add", "--"];
        add.extend(files.iter().map(String::as_str));
        git.run(&dir, &add).await?;
        // Initial commit uses the user's configured identity; report a friendly error otherwise.
        git.run_with(
            &dir,
            &["commit", "--quiet", "-F", "-"],
            RunOptions { stdin: Some(b"Initial commit\n".to_vec()), ..Default::default() },
        )
        .await
        .map_err(|e| {
            if e.detail.as_deref().unwrap_or("").contains("Please tell me who you are") {
                AppError::invalid("The repository was created, but the initial commit failed because your Git name and email are not configured. Set them in Settings › Git.")
            } else {
                e
            }
        })?;
    }
    Ok(dir)
}

/// Pick the folder name git would use for a clone URL.
pub fn clone_dir_name(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    let last = trimmed.rsplit(['/', ':']).next().unwrap_or("repository");
    let name = last.strip_suffix(".git").unwrap_or(last);
    if name.is_empty() {
        "repository".into()
    } else {
        name.to_string()
    }
}

pub async fn clone(git: &Git, url: &str, dest: &Path, branch: Option<&str>, opts: RunOptions) -> AppResult<()> {
    validate::remote_url(url)?;
    if dest.exists() && std::fs::read_dir(dest).map(|mut d| d.next().is_some()).unwrap_or(true) {
        return Err(AppError::invalid(format!("The destination {} already exists and is not empty.", dest.display())));
    }
    let parent = dest.parent().ok_or_else(|| AppError::invalid("Invalid destination"))?;
    if !parent.is_dir() {
        std::fs::create_dir_all(parent)?;
    }
    let dest_s = dest.to_string_lossy().to_string();
    let mut args = vec!["clone", "--progress", "--recurse-submodules"];
    if let Some(b) = branch.filter(|b| !b.is_empty()) {
        validate::ref_name(b)?;
        args.push("--branch");
        args.push(b);
    }
    args.push("--");
    args.push(url.trim());
    args.push(&dest_s);
    let res = git.run_with(parent, &args, opts).await;
    if res.is_err() {
        // Don't leave a half-cloned folder behind (git usually cleans up, but not when killed).
        if dest.exists() && dest.join(".git").exists() {
            let _ = std::fs::remove_dir_all(dest);
        }
    }
    res.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clone_names() {
        assert_eq!(clone_dir_name("https://github.com/desktop/desktop.git"), "desktop");
        assert_eq!(clone_dir_name("git@github.com:owner/my-repo.git"), "my-repo");
        assert_eq!(clone_dir_name("https://gitlab.com/group/sub/proj/"), "proj");
        assert_eq!(clone_dir_name("/srv/git/thing"), "thing");
    }

    #[test]
    fn submodule_status() {
        let raw = " 1234567890123456789012345678901234567890 libs/a (v1.0)\n-abcdefabcdefabcdefabcdefabcdefabcdefabcd libs/b\n";
        let s = parse_submodule_status(raw);
        assert_eq!(s.len(), 2);
        assert_eq!(s[0].path, "libs/a");
        assert_eq!(s[0].describe.as_deref(), Some("v1.0"));
        assert_eq!(s[1].state, "notInitialized");
    }
}
