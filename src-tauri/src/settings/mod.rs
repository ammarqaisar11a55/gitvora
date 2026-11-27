//! Persistent, non-secret application state (`state.json` in the app config dir).
//!
//! Window geometry is handled by the window-state plugin; access tokens live in
//! the system keyring. Everything here is safe to store in plain text.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::error::AppResult;

pub const STATE_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryEntry {
    pub path: String,
    pub name: String,
    pub added_at: i64,
    pub last_opened_at: i64,
    /// Optional grouping label shown in the repository list (defaults to the owner/host).
    #[serde(default)]
    pub group: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    /// `light`, `dark` or `system`.
    pub theme: String,
    /// Editor id from detection, `custom`, or `system` (default application).
    pub editor: String,
    pub custom_editor_command: String,
    /// Merge tool passed to `git mergetool --tool`; empty uses git's configuration.
    pub merge_tool: String,
    /// `unified` or `split`.
    pub diff_view: String,
    pub diff_ignore_whitespace: bool,
    pub diff_tab_size: u8,
    pub diff_wrap: bool,
    pub load_avatars: bool,
    pub confirm_discard: bool,
    pub confirm_force_push: bool,
    pub confirm_remove_repository: bool,
    pub confirm_undo_commit: bool,
    pub default_clone_dir: String,
    pub native_title_bar: bool,
    pub ui_scale: f32,
    pub check_for_updates: bool,
    pub last_update_check: i64,
    /// Command id -> accelerator (`Mod+Shift+P`). Missing entries use defaults.
    pub shortcuts: HashMap<String, String>,
    /// OAuth client id for GitHub device flow (overrides the built-in one).
    pub github_client_id: String,
    pub sidebar_width: u32,
    pub show_stash_hint: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            // Inside the snap, host editors are reachable only through the portal's app chooser.
            editor: if std::env::var_os("SNAP").is_some() { "choose".into() } else { "system".into() },
            custom_editor_command: String::new(),
            merge_tool: String::new(),
            diff_view: "unified".into(),
            diff_ignore_whitespace: false,
            diff_tab_size: 4,
            diff_wrap: false,
            load_avatars: true,
            confirm_discard: true,
            confirm_force_push: true,
            confirm_remove_repository: true,
            confirm_undo_commit: false,
            default_clone_dir: String::new(),
            native_title_bar: false,
            ui_scale: 1.0,
            check_for_updates: std::env::var_os("SNAP").is_none(),
            last_update_check: 0,
            shortcuts: HashMap::new(),
            github_client_id: String::new(),
            sidebar_width: 260,
            show_stash_hint: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// Stable id; also the keyring entry name for the token.
    pub id: String,
    /// `github` or `enterprise`.
    pub kind: String,
    /// Web origin, e.g. `https://github.com`.
    pub web_url: String,
    /// REST API base, e.g. `https://api.github.com`.
    pub api_url: String,
    pub login: String,
    pub name: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub added_at: i64,
}

impl Account {
    pub fn host(&self) -> String {
        url::Url::parse(&self.web_url).ok().and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase())).unwrap_or_default()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PersistedState {
    pub version: u32,
    pub repositories: Vec<RepositoryEntry>,
    pub selected_repository: Option<String>,
    /// Repository path -> last selected tab (`changes` / `history`).
    pub last_tab: HashMap<String, String>,
    pub preferences: Preferences,
    pub accounts: Vec<Account>,
    pub onboarding_complete: bool,
    /// Keys of Git credentials saved in the keyring by the credential helper
    /// (e.g. `https://gitlab.com`). Secrets themselves are only in the keyring.
    pub saved_credentials: Vec<String>,
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            version: STATE_VERSION,
            repositories: Vec::new(),
            selected_repository: None,
            last_tab: HashMap::new(),
            preferences: Preferences::default(),
            accounts: Vec::new(),
            onboarding_complete: false,
            saved_credentials: Vec::new(),
        }
    }
}

pub struct SettingsStore {
    path: PathBuf,
    state: Mutex<PersistedState>,
}

impl SettingsStore {
    pub fn load(path: PathBuf) -> Self {
        let state = std::fs::read_to_string(&path)
            .ok()
            .and_then(|s| match serde_json::from_str::<PersistedState>(&s) {
                Ok(st) => Some(st),
                Err(e) => {
                    log::warn!("Ignoring unreadable state file {}: {e}", path.display());
                    // Keep a copy so the user doesn't silently lose their list.
                    let _ = std::fs::copy(&path, path.with_extension("json.bak"));
                    None
                }
            })
            .unwrap_or_default();
        Self { path, state: Mutex::new(state) }
    }

    pub fn path(&self) -> &PathBuf {
        &self.path
    }

    pub fn get(&self) -> PersistedState {
        self.state.lock().unwrap().clone()
    }

    /// Mutate the state and persist it atomically.
    pub fn update<T>(&self, f: impl FnOnce(&mut PersistedState) -> T) -> AppResult<T> {
        let (result, snapshot) = {
            let mut guard = self.state.lock().unwrap();
            let r = f(&mut guard);
            (r, guard.clone())
        };
        self.write(&snapshot)?;
        Ok(result)
    }

    fn write(&self, state: &PersistedState) -> AppResult<()> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(state)?)?;
        std::fs::rename(&tmp, &self.path)?;
        Ok(())
    }
}

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_and_tolerates_unknown_fields() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state.json");
        std::fs::write(&path, r#"{"version":1,"preferences":{"theme":"dark","futureThing":true},"somethingNew":1}"#).unwrap();
        let store = SettingsStore::load(path.clone());
        assert_eq!(store.get().preferences.theme, "dark");
        assert!(store.get().preferences.confirm_discard);
        store
            .update(|s| {
                s.repositories.push(RepositoryEntry {
                    path: "/r".into(),
                    name: "r".into(),
                    added_at: 1,
                    last_opened_at: 2,
                    group: None,
                })
            })
            .unwrap();
        let again = SettingsStore::load(path);
        assert_eq!(again.get().repositories.len(), 1);
    }

    #[test]
    fn corrupt_file_falls_back_to_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state.json");
        std::fs::write(&path, "{not json").unwrap();
        let store = SettingsStore::load(path.clone());
        assert!(store.get().repositories.is_empty());
        assert!(path.with_extension("json.bak").exists());
    }
}
