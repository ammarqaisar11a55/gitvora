//! Tags.

use std::path::Path;

use serde::Serialize;

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub name: String,
    /// Commit the tag points to (peeled).
    pub target: String,
    pub annotated: bool,
    pub message: String,
    pub date: i64,
}

pub fn parse_tags(raw: &str) -> Vec<Tag> {
    raw.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.splitn(6, '\0').collect();
            if f.len() < 6 {
                return None;
            }
            let annotated = f[1] == "tag";
            let target = if annotated && !f[3].is_empty() { f[3] } else { f[2] };
            Some(Tag {
                name: f[0].to_string(),
                target: target.to_string(),
                annotated,
                message: f[4].to_string(),
                date: f[5].trim().parse().unwrap_or(0),
            })
        })
        .collect()
}

pub async fn list(git: &Git, repo: &Path) -> AppResult<Vec<Tag>> {
    let out = git
        .run_text(
            repo,
            &[
                "for-each-ref",
                "--sort=-creatordate",
                "--format=%(refname:short)%00%(objecttype)%00%(objectname)%00%(*objectname)%00%(contents:subject)%00%(creatordate:unix)",
                "refs/tags",
            ],
        )
        .await?;
    Ok(parse_tags(&out))
}

pub async fn create(git: &Git, repo: &Path, name: &str, target: &str, message: Option<&str>) -> AppResult<()> {
    validate::ref_name(name)?;
    validate::revision(target)?;
    match message.filter(|m| !m.trim().is_empty()) {
        Some(m) => git.run(repo, &["tag", "--annotate", "--message", m, name, target]).await?,
        None => git.run(repo, &["tag", name, target]).await?,
    };
    Ok(())
}

pub async fn delete(git: &Git, repo: &Path, name: &str) -> AppResult<()> {
    validate::ref_name(name)?;
    git.run(repo, &["tag", "--delete", name]).await?;
    Ok(())
}

pub async fn push(git: &Git, repo: &Path, remote: &str, name: &str, opts: RunOptions) -> AppResult<()> {
    validate::remote_name(remote)?;
    validate::ref_name(name)?;
    let spec = format!("refs/tags/{name}:refs/tags/{name}");
    git.run_with(repo, &["push", "--progress", remote, &spec], opts).await?;
    Ok(())
}

pub async fn delete_remote(git: &Git, repo: &Path, remote: &str, name: &str, opts: RunOptions) -> AppResult<()> {
    validate::remote_name(remote)?;
    validate::ref_name(name)?;
    let spec = format!("refs/tags/{name}");
    git.run_with(repo, &["push", remote, "--delete", &spec], opts).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tags() {
        let raw = "v1.0\0tag\0aaa\0ccc\0Release 1\0100\nlight\0commit\0bbb\0\0Some commit\0200\n";
        let t = parse_tags(raw);
        assert_eq!(t.len(), 2);
        assert!(t[0].annotated);
        assert_eq!(t[0].target, "ccc");
        assert!(!t[1].annotated);
        assert_eq!(t[1].target, "bbb");
    }
}
