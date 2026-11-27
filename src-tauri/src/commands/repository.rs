//! Repository list management, creation and cloning.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use super::{credentials_env, progress_options, repo_path, AppState};
use crate::error::{AppError, AppResult};
use crate::git::progress::ProgressKind;
use crate::git::{remote, repo, validate, worktree};
use crate::providers::{self, HostedRepository};
use crate::settings::{now, RepositoryEntry};

fn display_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string_lossy().to_string())
}

/// Add (or refresh) a repository in the persisted list and select it.
fn remember(state: &AppState, path: &Path) -> AppResult<RepositoryEntry> {
    let path_s = path.to_string_lossy().to_string();
    let name = display_name(path);
    state.settings.update(|s| {
        let t = now();
        let entry = match s.repositories.iter_mut().find(|r| r.path == path_s) {
            Some(e) => {
                e.last_opened_at = t;
                e.clone()
            }
            None => {
                let e = RepositoryEntry { path: path_s.clone(), name, added_at: t, last_opened_at: t, group: None };
                s.repositories.push(e.clone());
                e
            }
        };
        s.selected_repository = Some(path_s.clone());
        s.onboarding_complete = true;
        entry
    })
}

#[tauri::command]
pub async fn repo_add(state: State<'_, AppState>, path: String) -> AppResult<RepositoryEntry> {
    let git = state.git()?;
    let dir = validate::absolute_dir(&path)?;
    let top = repo::discover(&git, &dir).await?;
    remember(&state, &top)
}

#[tauri::command]
pub async fn repo_remove(state: State<'_, AppState>, path: String) -> AppResult<()> {
    state.settings.update(|s| {
        s.repositories.retain(|r| r.path != path);
        s.last_tab.remove(&path);
        if s.selected_repository.as_deref() == Some(path.as_str()) {
            s.selected_repository = s.repositories.iter().max_by_key(|r| r.last_opened_at).map(|r| r.path.clone());
        }
    })
}

#[tauri::command]
pub async fn repo_select(state: State<'_, AppState>, path: Option<String>) -> AppResult<()> {
    state.settings.update(|s| {
        if let Some(p) = &path {
            if let Some(e) = s.repositories.iter_mut().find(|r| &r.path == p) {
                e.last_opened_at = now();
            }
        }
        s.selected_repository = path;
    })
}

#[tauri::command]
pub async fn repo_set_group(state: State<'_, AppState>, path: String, group: Option<String>) -> AppResult<()> {
    let group = group.map(|g| g.trim().to_string()).filter(|g| !g.is_empty());
    state.settings.update(|s| {
        if let Some(e) = s.repositories.iter_mut().find(|r| r.path == path) {
            e.group = group;
        }
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRepoRequest {
    pub parent: String,
    pub name: String,
    pub description: Option<String>,
    pub default_branch: Option<String>,
    pub readme: bool,
    pub gitignore: Option<String>,
    pub license: Option<String>,
}

#[tauri::command]
pub async fn repo_create(state: State<'_, AppState>, request: CreateRepoRequest) -> AppResult<RepositoryEntry> {
    let git = state.git()?;
    let parent = validate::absolute_dir(&request.parent)?;
    let author = crate::git::config::get(&git, &parent, "user.name", None).await.ok().flatten();
    let dir = repo::create(
        &git,
        repo::InitOptions {
            parent: &parent,
            name: request.name.trim(),
            default_branch: request.default_branch.as_deref(),
            description: request.description.as_deref(),
            readme: request.readme,
            gitignore: request.gitignore.as_deref(),
            license: request.license.as_deref(),
            author: author.as_deref(),
        },
    )
    .await?;
    remember(&state, &dir)
}

/// Turn an existing folder that isn't a repository yet into one.
#[tauri::command]
pub async fn repo_init_existing(
    state: State<'_, AppState>,
    path: String,
    default_branch: Option<String>,
) -> AppResult<RepositoryEntry> {
    let git = state.git()?;
    let dir = repo_path(&path)?;
    repo::init_existing(&git, &dir, default_branch.as_deref()).await?;
    remember(&state, &dir)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloneRequest {
    pub url: String,
    pub parent: String,
    pub name: Option<String>,
    pub branch: Option<String>,
    pub account_id: Option<String>,
    pub op_id: String,
}

#[tauri::command]
pub async fn repo_clone(app: AppHandle, state: State<'_, AppState>, request: CloneRequest) -> AppResult<RepositoryEntry> {
    let git = state.git()?;
    validate::remote_url(&request.url)?;
    let parent = validate::absolute_dir(&request.parent)?;
    let name = request
        .name
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| repo::clone_dir_name(&request.url));
    validate::folder_name(&name)?;
    let dest = parent.join(&name);
    let (env, _cred) = credentials_env(&state, &request.url, request.account_id.as_deref(), &format!("Cloning {name}"));
    let (opts, _guard) = progress_options(&app, &state, &request.op_id, ProgressKind::Clone, env);
    repo::clone(&git, &request.url, &dest, request.branch.as_deref(), opts).await?;
    remember(&state, &dest)
}

#[tauri::command]
pub async fn repo_cancel_operation(state: State<'_, AppState>, op_id: String) -> AppResult<bool> {
    Ok(state.ops.cancel(&op_id))
}

#[tauri::command]
pub async fn repo_scan(root: String, depth: Option<usize>) -> AppResult<Vec<String>> {
    let dir = repo_path(&root)?;
    let depth = depth.unwrap_or(3).min(6);
    tokio::task::spawn_blocking(move || crate::filesystem::scan_for_repositories(&dir, depth, 500))
        .await
        .map_err(|e| AppError::internal(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    pub name: String,
    pub fetch_url: String,
    pub push_url: String,
    pub hosted: Option<HostedRepository>,
    /// Id of a signed-in account that can authenticate to this remote.
    pub account_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryInfo {
    pub path: String,
    pub name: String,
    pub git_dir: String,
    pub remotes: Vec<RemoteInfo>,
    pub submodules: Vec<repo::Submodule>,
    pub lfs: repo::LfsInfo,
    pub shallow: bool,
    pub worktrees: Vec<worktree::Worktree>,
    pub has_hooks: bool,
}

#[tauri::command]
pub async fn repo_info(state: State<'_, AppState>, repo: String) -> AppResult<RepositoryInfo> {
    let git = state.git()?;
    let path = repo_path(&repo)?;
    let enterprise = state.enterprise_hosts();
    let (remotes, submodules, lfs, worktrees, git_dir) = tokio::try_join!(
        remote::list(&git, &path),
        repo::submodules(&git, &path),
        repo::lfs_info(&git, &path),
        worktree::list(&git, &path),
        repo::git_dir(&git, &path),
    )?;
    let shallow = repo::is_shallow(&git, &path).await;
    let hooks_dir = git
        .run_text(&path, &["rev-parse", "--git-path", "hooks"])
        .await
        .map(|p| path.join(p.trim()))
        .unwrap_or_else(|_| git_dir.join("hooks"));
    let has_hooks = std::fs::read_dir(&hooks_dir)
        .map(|d| d.flatten().any(|e| !e.file_name().to_string_lossy().ends_with(".sample")))
        .unwrap_or(false);
    let remotes = remotes
        .into_iter()
        .map(|r| {
            let hosted = providers::parse_remote(&r.fetch_url, &enterprise);
            let account_id = hosted.as_ref().and_then(|h| state.account_for_host(&h.host)).map(|a| a.id);
            RemoteInfo {
                name: r.name,
                fetch_url: crate::git::runner::redact_url(&r.fetch_url),
                push_url: crate::git::runner::redact_url(&r.push_url),
                hosted,
                account_id,
            }
        })
        .collect();
    Ok(RepositoryInfo {
        name: display_name(&path),
        path: path.to_string_lossy().into(),
        git_dir: git_dir.to_string_lossy().into(),
        remotes,
        submodules,
        lfs,
        shallow,
        worktrees,
        has_hooks,
    })
}

/// Contents of the repository's top-level `.gitignore` (empty if missing).
#[tauri::command]
pub async fn repo_read_gitignore(repo: String) -> AppResult<String> {
    let path = repo_path(&repo)?.join(".gitignore");
    Ok(std::fs::read_to_string(path).unwrap_or_default())
}

#[tauri::command]
pub async fn repo_write_gitignore(repo: String, content: String) -> AppResult<()> {
    let path = repo_path(&repo)?.join(".gitignore");
    if content.trim().is_empty() {
        if path.exists() {
            std::fs::write(&path, "")?;
        }
        return Ok(());
    }
    let mut c = content;
    if !c.ends_with('\n') {
        c.push('\n');
    }
    std::fs::write(path, c)?;
    Ok(())
}
