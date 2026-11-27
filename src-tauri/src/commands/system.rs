//! Desktop integration, diagnostics, logs and updates.

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use super::{repo_path, AppState};
use crate::error::{AppError, AppResult};
use crate::filesystem::{self, EditorInfo};

#[tauri::command]
pub async fn detect_editors() -> AppResult<Vec<EditorInfo>> {
    tokio::task::spawn_blocking(filesystem::detect_editors).await.map_err(|e| AppError::internal(e.to_string()))
}

#[tauri::command]
pub async fn open_in_editor(state: State<'_, AppState>, repo: String, file: Option<String>) -> AppResult<()> {
    let dir = repo_path(&repo)?;
    let target = match file {
        Some(f) => {
            crate::git::validate::relative_path(&f)?;
            dir.join(f)
        }
        None => dir,
    };
    let prefs = state.settings.get().preferences;
    filesystem::open_in_editor(&prefs.editor, &prefs.custom_editor_command, &target)
}

#[tauri::command]
pub async fn open_folder(path: String) -> AppResult<()> {
    filesystem::open_path(&repo_path(&path)?)
}

/// Open a file inside a repository with the desktop's default application.
#[tauri::command]
pub async fn open_file(repo: String, path: String) -> AppResult<()> {
    crate::git::validate::relative_path(&path)?;
    filesystem::open_path(&repo_path(&repo)?.join(path))
}

#[tauri::command]
pub async fn reveal_file(repo: String, path: String) -> AppResult<()> {
    crate::git::validate::relative_path(&path)?;
    filesystem::reveal(&repo_path(&repo)?.join(path))
}

#[tauri::command]
pub async fn open_external_url(url: String) -> AppResult<()> {
    filesystem::open_url(&url)
}

#[tauri::command]
pub async fn path_exists(path: String) -> AppResult<bool> {
    Ok(crate::git::validate::absolute_dir(&path).map(|p| p.exists()).unwrap_or(false))
}

#[tauri::command]
pub async fn default_clone_dir(state: State<'_, AppState>) -> AppResult<String> {
    let pref = state.settings.get().preferences.default_clone_dir;
    if !pref.trim().is_empty() {
        return Ok(pref);
    }
    let home = crate::git::validate::real_home().unwrap_or_else(|| "/".into());
    let candidates = [
        home.join("Projects"),
        home.join("projects"),
        home.join("src"),
        home.join("code"),
        home.join("Documents").join("GitHub"),
    ];
    let dir = candidates.iter().find(|p| p.is_dir()).cloned().unwrap_or_else(|| home.join("Projects"));
    Ok(dir.to_string_lossy().into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    pub app_version: String,
    pub tauri_version: String,
    pub git_path: Option<String>,
    pub git_version: Option<String>,
    pub git_lfs_version: Option<String>,
    pub os: String,
    pub kernel: String,
    pub desktop: String,
    pub session_type: String,
    pub snap: Option<String>,
    pub keyring_available: bool,
    pub config_dir: String,
    pub log_dir: String,
    pub cache_dir: String,
    pub cache_size: u64,
    pub state_file: String,
    pub repository_count: usize,
    pub account_count: usize,
}

fn os_name() -> String {
    std::fs::read_to_string("/etc/os-release")
        .ok()
        .and_then(|s| s.lines().find_map(|l| l.strip_prefix("PRETTY_NAME=").map(|v| v.trim_matches('"').to_string())))
        .unwrap_or_else(|| std::env::consts::OS.to_string())
}

#[tauri::command]
pub async fn diagnostics(app: AppHandle, state: State<'_, AppState>) -> AppResult<Diagnostics> {
    let git = state.git().ok();
    let lfs = match &git {
        Some(g) => g.run(std::path::Path::new("/"), &["lfs", "version"]).await.ok().map(|o| o.stdout_str().trim().to_string()),
        None => None,
    };
    let paths = app.path();
    let config_dir = paths.app_config_dir().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let log_dir = paths.app_log_dir().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let cache = paths.app_cache_dir().ok();
    let cache_size = match cache.clone() {
        Some(c) => tokio::task::spawn_blocking(move || filesystem::dir_size(&c)).await.unwrap_or(0),
        None => 0,
    };
    let persisted = state.settings.get();
    Ok(Diagnostics {
        app_version: env!("CARGO_PKG_VERSION").into(),
        tauri_version: tauri::VERSION.into(),
        git_path: git.as_ref().map(|g| g.exe().to_string_lossy().into()),
        git_version: git.as_ref().map(|g| g.version().into()),
        git_lfs_version: lfs,
        os: os_name(),
        kernel: std::fs::read_to_string("/proc/sys/kernel/osrelease").map(|s| s.trim().to_string()).unwrap_or_default(),
        desktop: std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_else(|_| "unknown".into()),
        session_type: std::env::var("XDG_SESSION_TYPE").unwrap_or_else(|_| "unknown".into()),
        snap: std::env::var("SNAP_REVISION")
            .ok()
            .map(|r| format!("{} (revision {r})", std::env::var("SNAP_NAME").unwrap_or_default())),
        keyring_available: crate::security::credentials::available().await,
        config_dir,
        log_dir,
        cache_dir: cache.map(|c| c.to_string_lossy().to_string()).unwrap_or_default(),
        cache_size,
        state_file: state.settings.path().to_string_lossy().into(),
        repository_count: persisted.repositories.len(),
        account_count: persisted.accounts.len(),
    })
}

/// Last `lines` lines of the current application log.
#[tauri::command]
pub async fn read_log(app: AppHandle, lines: Option<usize>) -> AppResult<String> {
    let dir = app.path().app_log_dir()?;
    let mut newest: Option<(std::time::SystemTime, std::path::PathBuf)> = None;
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().map(|x| x == "log").unwrap_or(false) {
                let m = e.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
                if newest.as_ref().map(|(t, _)| m > *t).unwrap_or(true) {
                    newest = Some((m, p));
                }
            }
        }
    }
    let Some((_, path)) = newest else { return Ok(String::new()) };
    let content = std::fs::read_to_string(path)?;
    let n = lines.unwrap_or(400).min(5000);
    let all: Vec<&str> = content.lines().collect();
    Ok(all[all.len().saturating_sub(n)..].join("\n"))
}

#[tauri::command]
pub async fn open_log_folder(app: AppHandle) -> AppResult<()> {
    let dir = app.path().app_log_dir()?;
    std::fs::create_dir_all(&dir)?;
    filesystem::open_path(&dir)
}

/// Clear webview caches (avatars and other downloaded images) and the app cache dir.
#[tauri::command]
pub async fn clear_cache(app: AppHandle) -> AppResult<()> {
    if let Some(w) = app.get_webview_window("main") {
        w.clear_all_browsing_data()?;
    }
    if let Ok(dir) = app.path().app_cache_dir() {
        if dir.is_dir() {
            for e in std::fs::read_dir(&dir)?.flatten() {
                let p = e.path();
                let _ = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
            }
        }
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: Option<String>,
    pub update_available: bool,
    pub url: Option<String>,
    pub managed_by: Option<String>,
}

pub const RELEASES_API: &str = "https://api.github.com/repos/ammarqaisar11a55/gitvora/releases/latest";

fn version_tuple(v: &str) -> Vec<u64> {
    v.trim_start_matches('v').split(['.', '-']).take(3).map(|p| p.parse().unwrap_or(0)).collect()
}

/// Check GitHub releases for a newer version. Snap installs are updated by snapd.
#[tauri::command]
pub async fn check_for_updates(state: State<'_, AppState>) -> AppResult<UpdateInfo> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    state.settings.update(|s| s.preferences.last_update_check = crate::settings::now())?;
    let managed_by = std::env::var_os("SNAP").map(|_| "snap".to_string());
    #[derive(serde::Deserialize)]
    struct Release {
        tag_name: String,
        html_url: String,
    }
    let resp = state.http.get(RELEASES_API).header(reqwest::header::ACCEPT, "application/vnd.github+json").send().await?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateInfo { current, latest: None, update_available: false, url: None, managed_by });
    }
    let rel: Release = resp.error_for_status()?.json().await?;
    let update_available = version_tuple(&rel.tag_name) > version_tuple(&current);
    Ok(UpdateInfo { current, latest: Some(rel.tag_name), update_available, url: Some(rel.html_url), managed_by })
}

#[cfg(test)]
mod tests {
    #[test]
    fn compares_versions() {
        assert!(super::version_tuple("v0.2.0") > super::version_tuple("0.1.9"));
        assert!(super::version_tuple("1.0.0") == super::version_tuple("v1.0.0"));
    }
}
