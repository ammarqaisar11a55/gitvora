//! Tauri command handlers. Thin wrappers that validate input, call the git /
//! GitHub services and translate results for the frontend.

pub mod app;
pub mod git;
pub mod github;
pub mod repository;
pub mod system;
pub mod trampoline;

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use tauri::{AppHandle, Emitter};

use crate::error::{AppError, AppResult};
use crate::git::progress::{ProgressKind, ProgressTracker};
use crate::git::runner::LineSink;
use crate::git::{Git, Operations, RunOptions};
use crate::providers;
use crate::security::trampoline::{TokenGuard, Trampoline};
use crate::settings::{Account, SettingsStore};

pub const PROGRESS_EVENT: &str = "git-progress";

pub struct AppState {
    git: RwLock<Option<Git>>,
    git_error: RwLock<Option<AppError>>,
    pub ops: Operations,
    pub settings: SettingsStore,
    pub http: reqwest::Client,
    pub trampoline: OnceLock<Arc<Trampoline>>,
}

impl AppState {
    pub fn new(settings: SettingsStore) -> Self {
        let (git, err) = match Git::discover() {
            Ok(g) => (Some(g), None),
            Err(e) => {
                log::error!("git discovery failed: {}", e.message);
                (None, Some(e))
            }
        };
        let http = reqwest::Client::builder()
            .user_agent(crate::github::api::USER_AGENT)
            .connect_timeout(std::time::Duration::from_secs(15))
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .expect("HTTP client");
        Self {
            git: RwLock::new(git),
            git_error: RwLock::new(err),
            ops: Operations::default(),
            settings,
            http,
            trampoline: OnceLock::new(),
        }
    }

    pub fn git(&self) -> AppResult<Git> {
        if let Some(g) = self.git.read().unwrap().clone() {
            return Ok(g);
        }
        // Git may have been installed since startup; try again.
        let g = Git::discover()?;
        *self.git.write().unwrap() = Some(g.clone());
        *self.git_error.write().unwrap() = None;
        Ok(g)
    }

    pub fn git_error(&self) -> Option<AppError> {
        self.git_error.read().unwrap().clone()
    }

    pub fn accounts(&self) -> Vec<Account> {
        self.settings.get().accounts
    }

    pub fn account(&self, id: &str) -> AppResult<Account> {
        self.accounts()
            .into_iter()
            .find(|a| a.id == id)
            .ok_or_else(|| AppError::not_found("That account is no longer signed in."))
    }

    pub fn account_for_host(&self, host: &str) -> Option<Account> {
        self.accounts().into_iter().find(|a| a.host().eq_ignore_ascii_case(host))
    }

    pub fn enterprise_hosts(&self) -> Vec<String> {
        self.accounts().iter().filter(|a| a.kind == "enterprise").map(|a| a.host()).collect()
    }
}

/// Validate and normalise a repository path coming from the UI.
pub fn repo_path(p: &str) -> AppResult<PathBuf> {
    let path = crate::git::validate::absolute_dir(p)?;
    if !path.is_dir() {
        return Err(AppError::not_found(format!(
            "The repository folder {} could not be found. It may have been moved or deleted.",
            path.display()
        )));
    }
    Ok(path)
}

/// Environment that routes git / ssh credential prompts through the
/// trampoline for one operation. Keep the returned guard alive while git runs.
///
/// For HTTPS remotes on a host with a signed-in account, the user's own
/// credential helpers are disabled so the account's token is always used.
pub fn credentials_env(
    state: &AppState,
    url: &str,
    account_id: Option<&str>,
    title: &str,
) -> (Vec<(OsString, OsString)>, Option<TokenGuard>) {
    let Some(trampoline) = state.trampoline.get() else { return (vec![], None) };
    let reset = match providers::split_remote_url(url) {
        Some((proto, host, _)) if proto == "https" => match account_id {
            Some(id) => state.account(id).map(|a| a.host().eq_ignore_ascii_case(&host)).unwrap_or(false),
            None => state.account_for_host(&host).is_some(),
        },
        _ => false,
    };
    let (env, guard) = trampoline.env(title, reset);
    (env, Some(guard))
}

/// Removes the operation from the registry when dropped.
pub struct OpGuard<'a> {
    ops: &'a Operations,
    id: String,
}

impl Drop for OpGuard<'_> {
    fn drop(&mut self) {
        self.ops.finish(&self.id);
    }
}

/// Build run options that emit progress events and can be cancelled by `op_id`.
pub fn progress_options<'a>(
    app: &AppHandle,
    state: &'a AppState,
    op_id: &str,
    kind: ProgressKind,
    env: Vec<(OsString, OsString)>,
) -> (RunOptions, OpGuard<'a>) {
    let tracker = Arc::new(Mutex::new(ProgressTracker::new(kind, op_id)));
    let app = app.clone();
    let sink: LineSink = Arc::new(move |line: &str| {
        if let Some(ev) = tracker.lock().unwrap().update(line) {
            let _ = app.emit(PROGRESS_EVENT, ev);
        }
    });
    let cancel = state.ops.register(op_id);
    (
        RunOptions { on_stderr: Some(sink), cancel: Some(cancel), env, ..Default::default() },
        OpGuard { ops: &state.ops, id: op_id.to_string() },
    )
}
