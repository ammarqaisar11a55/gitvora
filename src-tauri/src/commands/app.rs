//! Application bootstrap and preferences.

use serde::Serialize;
use tauri::State;

use super::AppState;
use crate::error::{AppError, AppResult};
use crate::settings::{PersistedState, Preferences};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitInstall {
    pub path: String,
    pub version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub state: PersistedState,
    pub git: Option<GitInstall>,
    pub git_error: Option<AppError>,
    pub app_version: String,
    pub in_snap: bool,
    pub device_flow_available: bool,
}

#[tauri::command]
pub async fn app_bootstrap(state: State<'_, AppState>) -> AppResult<Bootstrap> {
    let git = state.git().ok().map(|g| GitInstall { path: g.exe().to_string_lossy().into(), version: g.version().into() });
    let persisted = state.settings.get();
    let device_flow_available =
        crate::github::oauth::builtin_client_id().is_some() || !persisted.preferences.github_client_id.trim().is_empty();
    Ok(Bootstrap {
        git_error: if git.is_none() { state.git_error() } else { None },
        git,
        state: persisted,
        app_version: env!("CARGO_PKG_VERSION").into(),
        in_snap: std::env::var_os("SNAP").is_some(),
        device_flow_available,
    })
}

#[tauri::command]
pub async fn save_preferences(state: State<'_, AppState>, preferences: Preferences) -> AppResult<Preferences> {
    let mut p = preferences;
    p.ui_scale = p.ui_scale.clamp(0.8, 1.5);
    p.diff_tab_size = p.diff_tab_size.clamp(1, 16);
    p.sidebar_width = p.sidebar_width.clamp(200, 600);
    if !["light", "dark", "system"].contains(&p.theme.as_str()) {
        p.theme = "system".into();
    }
    if !["unified", "split"].contains(&p.diff_view.as_str()) {
        p.diff_view = "unified".into();
    }
    let saved = p.clone();
    state.settings.update(move |s| s.preferences = p)?;
    Ok(saved)
}

#[tauri::command]
pub async fn set_last_tab(state: State<'_, AppState>, repo: String, tab: String) -> AppResult<()> {
    if !["changes", "history"].contains(&tab.as_str()) {
        return Err(AppError::invalid("Unknown tab"));
    }
    state.settings.update(|s| {
        s.last_tab.insert(repo, tab);
    })
}

#[tauri::command]
pub async fn complete_onboarding(state: State<'_, AppState>) -> AppResult<()> {
    state.settings.update(|s| s.onboarding_complete = true)
}
