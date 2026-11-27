//! Input validation for values that end up as git arguments.
//!
//! Git is always executed without a shell, so there is no shell injection, but a
//! value starting with `-` could still be interpreted as an option. These checks
//! reject such values and other malformed input before git sees it.

use std::path::{Component, Path, PathBuf};

use crate::error::{AppError, AppResult};

/// Branch / tag / remote-tracking names (mirrors `git check-ref-format` rules).
pub fn ref_name(name: &str) -> AppResult<()> {
    let bad = name.is_empty()
        || name.len() > 255
        || name.starts_with('-')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name.ends_with(".lock")
        || name.contains("..")
        || name.contains("//")
        || name.contains("@{")
        || name == "@"
        || name.split('/').any(|c| c.starts_with('.') || c.ends_with(".lock"))
        || name.chars().any(|c| {
            c.is_control() || c == ' ' || c == '~' || c == '^' || c == ':' || c == '?' || c == '*' || c == '[' || c == '\\'
        });
    if bad {
        Err(AppError::invalid(format!("“{name}” is not a valid branch or tag name.")))
    } else {
        Ok(())
    }
}

/// Remote names (`origin`, `upstream`, …).
pub fn remote_name(name: &str) -> AppResult<()> {
    ref_name(name)?;
    if name.contains('/') {
        return Err(AppError::invalid("Remote names cannot contain “/”."));
    }
    Ok(())
}

/// A revision expression we accept from the UI: object ids, ref names and
/// simple suffixes like `HEAD~1`, `abc^`, `stash@{2}`, `origin/main`.
pub fn revision(rev: &str) -> AppResult<()> {
    let ok = !rev.is_empty()
        && rev.len() <= 512
        && !rev.starts_with('-')
        && rev.chars().all(|c| c.is_alphanumeric() || "/._-~^@{}+".contains(c));
    if ok {
        Ok(())
    } else {
        Err(AppError::invalid(format!("Invalid revision: {rev}")))
    }
}

/// A revision or a `a..b` / `a...b` range.
pub fn revision_or_range(rev: &str) -> AppResult<()> {
    revision(rev)
}

/// A full or abbreviated hexadecimal object id.
pub fn object_id(sha: &str) -> AppResult<()> {
    if (4..=64).contains(&sha.len()) && sha.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(AppError::invalid(format!("Invalid commit id: {sha}")))
    }
}

/// A path relative to the repository root that cannot escape it.
pub fn relative_path(p: &str) -> AppResult<()> {
    if p.is_empty() || p.contains('\0') {
        return Err(AppError::invalid("Empty or invalid path"));
    }
    let path = Path::new(p);
    if path.is_absolute() {
        return Err(AppError::invalid(format!("Path must be relative to the repository: {p}")));
    }
    for c in path.components() {
        match c {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::invalid(format!("Path escapes the repository: {p}")))
            }
            _ => {}
        }
    }
    Ok(())
}

/// Normalize a user-supplied absolute directory path.
pub fn absolute_dir(p: &str) -> AppResult<PathBuf> {
    if p.trim().is_empty() || p.contains('\0') {
        return Err(AppError::invalid("A folder path is required."));
    }
    let expanded = expand_home(p.trim());
    if !expanded.is_absolute() {
        return Err(AppError::invalid(format!("Please use an absolute path: {p}")));
    }
    Ok(expanded)
}

fn expand_home(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = real_home() {
            return home.join(rest);
        }
    } else if p == "~" {
        if let Some(home) = real_home() {
            return home;
        }
    }
    PathBuf::from(p)
}

/// The user's real home directory (outside any snap sandbox).
pub fn real_home() -> Option<PathBuf> {
    std::env::var_os("SNAP_REAL_HOME").filter(|h| !h.is_empty()).or_else(|| std::env::var_os("HOME")).map(PathBuf::from)
}

/// Name for a new repository folder.
pub fn folder_name(name: &str) -> AppResult<()> {
    let ok = !name.trim().is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\0')
        && !name.starts_with('-')
        && name.len() <= 255;
    if ok {
        Ok(())
    } else {
        Err(AppError::invalid(format!("“{name}” is not a valid folder name.")))
    }
}

/// Remote URLs accepted for clone / remote add.
pub fn remote_url(url: &str) -> AppResult<()> {
    let url = url.trim();
    let ok = !url.is_empty()
        && !url.starts_with('-')
        && !url.contains(char::is_whitespace)
        && !url.contains('\0')
        // `ext::` lets a URL run arbitrary commands; never accept it.
        && !url.to_ascii_lowercase().starts_with("ext::")
        && (url.contains("://") || url.contains(':') || url.starts_with('/') || url.starts_with("~"));
    if ok {
        Ok(())
    } else {
        Err(AppError::invalid(format!("“{url}” is not a valid repository URL or path.")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ref_names() {
        for good in ["main", "feature/login", "fix-123", "release/v1.2", "user/émoji"] {
            assert!(ref_name(good).is_ok(), "{good}");
        }
        for bad in ["", "-f", "a..b", "a b", "a~1", "x^", "a:b", "a/", "/a", ".hidden", "a.lock", "a@{1}", "a\\b", "x/.y"] {
            assert!(ref_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn revisions() {
        assert!(revision("HEAD~1").is_ok());
        assert!(revision("stash@{0}").is_ok());
        assert!(revision("origin/main").is_ok());
        assert!(revision("--upload-pack=x").is_err());
        assert!(revision("a b").is_err());
    }

    #[test]
    fn paths() {
        assert!(relative_path("src/main.rs").is_ok());
        assert!(relative_path("a file with spaces.txt").is_ok());
        assert!(relative_path("../etc/passwd").is_err());
        assert!(relative_path("/etc/passwd").is_err());
        assert!(relative_path("a/../../b").is_err());
    }

    #[test]
    fn urls() {
        assert!(remote_url("https://github.com/a/b.git").is_ok());
        assert!(remote_url("git@github.com:a/b.git").is_ok());
        assert!(remote_url("ssh://git@host:22/a/b").is_ok());
        assert!(remote_url("/srv/git/repo.git").is_ok());
        assert!(remote_url("ext::sh -c touch% /tmp/pwned").is_err());
        assert!(remote_url("--upload-pack=evil").is_err());
    }

    #[test]
    fn object_ids() {
        assert!(object_id("abc1234").is_ok());
        assert!(object_id("zzz").is_err());
    }
}
