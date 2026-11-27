//! Reading and (only on explicit user request) writing git configuration.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::runner::{Git, RunOptions};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConfigScope {
    Global,
    Local,
}

impl ConfigScope {
    fn flag(self) -> &'static str {
        match self {
            ConfigScope::Global => "--global",
            ConfigScope::Local => "--local",
        }
    }
}

/// Keys the UI is allowed to change. Anything else must be edited by hand.
const WRITABLE_KEYS: &[&str] = &[
    "user.name",
    "user.email",
    "init.defaultBranch",
    "core.editor",
    "merge.tool",
    "pull.rebase",
    "push.autoSetupRemote",
    "commit.gpgsign",
];

/// Read a single value (effective value when `scope` is `None`).
pub async fn get(git: &Git, cwd: &Path, key: &str, scope: Option<ConfigScope>) -> AppResult<Option<String>> {
    let mut args = vec!["config"];
    if let Some(s) = scope {
        args.push(s.flag());
    }
    args.push("--get");
    args.push(key);
    let out = git.run_with(cwd, &args, RunOptions { ok_codes: vec![1], ..Default::default() }).await?;
    if out.code == 1 {
        return Ok(None);
    }
    let v = out.stdout_str().trim_end_matches('\n').to_string();
    Ok(Some(v))
}

pub async fn set(git: &Git, cwd: &Path, key: &str, value: &str, scope: ConfigScope) -> AppResult<()> {
    if !WRITABLE_KEYS.contains(&key) {
        return Err(AppError::invalid(format!("Changing “{key}” from Gitvora is not supported.")));
    }
    if value.contains('\n') || value.contains('\0') {
        return Err(AppError::invalid("Configuration values cannot contain line breaks."));
    }
    if value.is_empty() {
        let out = git
            .run_with(cwd, &["config", scope.flag(), "--unset", key], RunOptions { ok_codes: vec![5], ..Default::default() })
            .await?;
        let _ = out;
    } else {
        git.run(cwd, &["config", scope.flag(), key, value]).await?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConfigEntry {
    pub scope: String,
    pub origin: String,
    pub key: String,
    pub value: String,
}

/// `git config --list --show-scope --show-origin -z`, with secrets masked.
pub async fn list(git: &Git, cwd: &Path) -> AppResult<Vec<ConfigEntry>> {
    let out = git.run(cwd, &["config", "--list", "--show-scope", "--show-origin", "-z"]).await?;
    Ok(parse_config_list(&out.stdout_str()))
}

pub fn parse_config_list(raw: &str) -> Vec<ConfigEntry> {
    // Records: scope \0 origin \0 key \n value \0
    let parts: Vec<&str> = raw.split('\0').collect();
    let mut entries = Vec::new();
    let mut i = 0;
    while i + 2 < parts.len() {
        let scope = parts[i];
        let origin = parts[i + 1];
        let kv = parts[i + 2];
        i += 3;
        if scope.is_empty() && origin.is_empty() {
            continue;
        }
        let (key, value) = kv.split_once('\n').unwrap_or((kv, ""));
        let lower = key.to_ascii_lowercase();
        let sensitive =
            lower.contains("token") || lower.contains("password") || lower.contains("secret") || lower.ends_with(".extraheader");
        let value = if sensitive { "••••••".to_string() } else { super::runner::redact_url(value) };
        entries.push(ConfigEntry { scope: scope.into(), origin: origin.into(), key: key.into(), value });
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_masks() {
        let raw = "global\0file:/home/u/.gitconfig\0user.name\nAnn\0local\0file:.git/config\0http.extraheader\nAUTHORIZATION: basic xyz\0local\0file:.git/config\0remote.origin.url\nhttps://u:p@host/r.git\0";
        let e = parse_config_list(raw);
        assert_eq!(e.len(), 3);
        assert_eq!(e[0].key, "user.name");
        assert_eq!(e[0].value, "Ann");
        assert_eq!(e[1].value, "••••••");
        assert_eq!(e[2].value, "https://***@host/r.git");
    }
}
