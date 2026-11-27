//! Commands operating on an open repository.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use super::{credentials_env, progress_options, repo_path, AppState};
use crate::error::{AppError, AppResult};
use crate::git::diff::{self, DiffOptions, FileDiff, WorkingSide};
use crate::git::log::{self, Commit, CommitFile};
use crate::git::ops::{self, CommitRequest, DiscardItem, DiscardResult, SequencerAction};
use crate::git::progress::ProgressKind;
use crate::git::remote::{self, ForceMode, PullStrategy, Remote};
use crate::git::repo::{self, OperationKind, OperationState};
use crate::git::status::{self, StatusSummary};
use crate::git::{blob, branch, config, stash, tag, worktree, RunOptions};

// ---------------------------------------------------------------- status

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryStatus {
    #[serde(flatten)]
    pub summary: StatusSummary,
    pub operation: OperationState,
    pub stash_count: usize,
}

#[tauri::command]
pub async fn git_status(state: State<'_, AppState>, repo: String) -> AppResult<RepositoryStatus> {
    let git = state.git()?;
    let path = repo_path(&repo)?;
    let (summary, operation, stashes) =
        tokio::try_join!(status::status(&git, &path), repo::operation_state(&git, &path), stash::list(&git, &path))?;
    Ok(RepositoryStatus { summary, operation, stash_count: stashes.len() })
}

// ---------------------------------------------------------------- diffs

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DiffFlags {
    pub ignore_whitespace: bool,
    pub force: bool,
}

impl From<DiffFlags> for DiffOptions {
    fn from(f: DiffFlags) -> Self {
        DiffOptions { ignore_whitespace: f.ignore_whitespace, force: f.force }
    }
}

#[tauri::command]
pub async fn git_working_diff(
    state: State<'_, AppState>,
    repo: String,
    path: String,
    old_path: Option<String>,
    side: String,
    flags: Option<DiffFlags>,
) -> AppResult<FileDiff> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let side = match side.as_str() {
        "staged" => WorkingSide::Staged,
        "untracked" => WorkingSide::Untracked,
        "conflicted" => WorkingSide::Conflicted,
        _ => WorkingSide::Unstaged,
    };
    diff::working_file_diff(&git, &dir, &path, old_path.as_deref(), side, flags.unwrap_or_default().into()).await
}

#[tauri::command]
pub async fn git_commit_diff(
    state: State<'_, AppState>,
    repo: String,
    sha: String,
    path: String,
    old_path: Option<String>,
    flags: Option<DiffFlags>,
) -> AppResult<FileDiff> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    diff::commit_file_diff(&git, &dir, &sha, &path, old_path.as_deref(), flags.unwrap_or_default().into()).await
}

#[tauri::command]
pub async fn git_range_diff(
    state: State<'_, AppState>,
    repo: String,
    from: String,
    to: String,
    path: String,
    old_path: Option<String>,
    flags: Option<DiffFlags>,
) -> AppResult<FileDiff> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    diff::range_file_diff(&git, &dir, &from, &to, &path, old_path.as_deref(), flags.unwrap_or_default().into()).await
}

#[tauri::command]
pub async fn git_blob_preview(
    state: State<'_, AppState>,
    repo: String,
    source: String,
    path: String,
) -> AppResult<blob::BlobPreview> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    blob::preview(&git, &dir, &source, &path).await
}

// ---------------------------------------------------------------- staging

#[tauri::command]
pub async fn git_stage(state: State<'_, AppState>, repo: String, paths: Vec<String>) -> AppResult<()> {
    ops::stage(&state.git()?, &repo_path(&repo)?, &paths).await
}

#[tauri::command]
pub async fn git_unstage(state: State<'_, AppState>, repo: String, paths: Vec<String>) -> AppResult<()> {
    ops::unstage(&state.git()?, &repo_path(&repo)?, &paths).await
}

#[tauri::command]
pub async fn git_stage_all(state: State<'_, AppState>, repo: String) -> AppResult<()> {
    ops::stage_all(&state.git()?, &repo_path(&repo)?).await
}

#[tauri::command]
pub async fn git_unstage_all(state: State<'_, AppState>, repo: String) -> AppResult<()> {
    ops::unstage_all(&state.git()?, &repo_path(&repo)?).await
}

#[tauri::command]
pub async fn git_discard(
    state: State<'_, AppState>,
    repo: String,
    items: Vec<DiscardItem>,
    permanent: bool,
) -> AppResult<DiscardResult> {
    ops::discard(&state.git()?, &repo_path(&repo)?, &items, permanent).await
}

#[tauri::command]
pub async fn git_ignore(repo: String, pattern: String) -> AppResult<()> {
    ops::ignore(&repo_path(&repo)?, &pattern)
}

// ---------------------------------------------------------------- commits

#[tauri::command]
pub async fn git_commit(state: State<'_, AppState>, repo: String, request: CommitRequest) -> AppResult<String> {
    ops::commit(&state.git()?, &repo_path(&repo)?, &request).await
}

#[tauri::command]
pub async fn git_undo_commit(state: State<'_, AppState>, repo: String) -> AppResult<()> {
    ops::undo_last_commit(&state.git()?, &repo_path(&repo)?).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub name: Option<String>,
    pub email: Option<String>,
}

/// Effective author identity for a repository (local overrides global).
#[tauri::command]
pub async fn git_identity(state: State<'_, AppState>, repo: String) -> AppResult<Identity> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let (name, email) =
        tokio::try_join!(config::get(&git, &dir, "user.name", None), config::get(&git, &dir, "user.email", None))?;
    Ok(Identity { name, email })
}

#[tauri::command]
pub async fn git_log(
    state: State<'_, AppState>,
    repo: String,
    rev: Option<String>,
    skip: usize,
    limit: usize,
    path: Option<String>,
    search: Option<String>,
) -> AppResult<Vec<Commit>> {
    log::log(&state.git()?, &repo_path(&repo)?, rev.as_deref(), skip, limit, path.as_deref(), search.as_deref()).await
}

#[tauri::command]
pub async fn git_commit_files(state: State<'_, AppState>, repo: String, sha: String) -> AppResult<Vec<CommitFile>> {
    log::commit_files(&state.git()?, &repo_path(&repo)?, &sha).await
}

#[tauri::command]
pub async fn git_range_files(state: State<'_, AppState>, repo: String, from: String, to: String) -> AppResult<Vec<CommitFile>> {
    log::range_files(&state.git()?, &repo_path(&repo)?, &from, &to).await
}

#[tauri::command]
pub async fn git_rev_list(
    state: State<'_, AppState>,
    repo: String,
    include: String,
    exclude: String,
    limit: Option<usize>,
) -> AppResult<Vec<String>> {
    log::rev_list(&state.git()?, &repo_path(&repo)?, &include, &exclude, limit.unwrap_or(1000)).await
}

#[tauri::command]
pub async fn git_ahead_behind(state: State<'_, AppState>, repo: String, a: String, b: String) -> AppResult<(u32, u32)> {
    log::ahead_behind(&state.git()?, &repo_path(&repo)?, &a, &b).await
}

// ---------------------------------------------------------------- branches

#[tauri::command]
pub async fn git_branches(state: State<'_, AppState>, repo: String) -> AppResult<Vec<branch::Branch>> {
    branch::list(&state.git()?, &repo_path(&repo)?).await
}

#[tauri::command]
pub async fn git_branch_create(
    state: State<'_, AppState>,
    repo: String,
    name: String,
    start_point: Option<String>,
    checkout: bool,
) -> AppResult<()> {
    branch::create(&state.git()?, &repo_path(&repo)?, name.trim(), start_point.as_deref(), checkout).await
}

#[tauri::command]
pub async fn git_checkout(state: State<'_, AppState>, repo: String, name: String, is_remote: bool) -> AppResult<()> {
    branch::checkout(&state.git()?, &repo_path(&repo)?, &name, is_remote).await
}

#[tauri::command]
pub async fn git_checkout_commit(state: State<'_, AppState>, repo: String, sha: String) -> AppResult<()> {
    branch::checkout_detached(&state.git()?, &repo_path(&repo)?, &sha).await
}

#[tauri::command]
pub async fn git_branch_rename(state: State<'_, AppState>, repo: String, old: String, new: String) -> AppResult<()> {
    branch::rename(&state.git()?, &repo_path(&repo)?, &old, new.trim()).await
}

#[tauri::command]
pub async fn git_branch_delete(
    state: State<'_, AppState>,
    repo: String,
    name: String,
    force: bool,
    remote: Option<String>,
) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    branch::delete(&git, &dir, &name, force).await?;
    if let Some(r) = remote {
        let url = remote::get_url(&git, &dir, &r).await?.unwrap_or_default();
        let (env, _cred) = credentials_env(&state, &url, None, "Deleting remote branch");
        branch::delete_remote(&git, &dir, &r, &name, env).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_delete_remote_branch(state: State<'_, AppState>, repo: String, remote: String, name: String) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let url = remote::get_url(&git, &dir, &remote).await?.unwrap_or_default();
    let (env, _cred) = credentials_env(&state, &url, None, "Deleting remote branch");
    branch::delete_remote(&git, &dir, &remote, &name, env).await
}

#[tauri::command]
pub async fn git_set_upstream(
    state: State<'_, AppState>,
    repo: String,
    branch: String,
    upstream: Option<String>,
) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    match upstream {
        Some(u) => branch::set_upstream(&git, &dir, &branch, &u).await,
        None => branch::unset_upstream(&git, &dir, &branch).await,
    }
}

// ---------------------------------------------------------------- merge & history ops

#[tauri::command]
pub async fn git_merge(state: State<'_, AppState>, repo: String, branch: String, squash: bool, no_ff: bool) -> AppResult<()> {
    ops::merge(&state.git()?, &repo_path(&repo)?, &branch, squash, no_ff).await
}

#[tauri::command]
pub async fn git_sequencer(state: State<'_, AppState>, repo: String, action: SequencerAction) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let op = repo::operation_state(&git, &dir).await?;
    if op.kind == OperationKind::None {
        return Err(AppError::invalid("No merge, rebase, cherry-pick or revert is in progress."));
    }
    ops::sequencer(&git, &dir, op.kind, action).await
}

#[tauri::command]
pub async fn git_revert(state: State<'_, AppState>, repo: String, sha: String) -> AppResult<()> {
    ops::revert(&state.git()?, &repo_path(&repo)?, &sha).await
}

#[tauri::command]
pub async fn git_cherry_pick(state: State<'_, AppState>, repo: String, shas: Vec<String>) -> AppResult<()> {
    ops::cherry_pick(&state.git()?, &repo_path(&repo)?, &shas).await
}

#[tauri::command]
pub async fn git_reset(state: State<'_, AppState>, repo: String, sha: String, mode: String) -> AppResult<()> {
    ops::reset(&state.git()?, &repo_path(&repo)?, &sha, &mode).await
}

#[tauri::command]
pub async fn git_mark_resolved(state: State<'_, AppState>, repo: String, paths: Vec<String>) -> AppResult<()> {
    ops::mark_resolved(&state.git()?, &repo_path(&repo)?, &paths).await
}

#[tauri::command]
pub async fn git_checkout_conflict_side(state: State<'_, AppState>, repo: String, path: String, side: String) -> AppResult<()> {
    ops::checkout_conflict_side(&state.git()?, &repo_path(&repo)?, &path, &side).await
}

/// Launch `git mergetool` for one file. Resolves when the tool exits.
#[tauri::command]
pub async fn git_open_mergetool(state: State<'_, AppState>, repo: String, path: String) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    crate::git::validate::relative_path(&path)?;
    let tool = state.settings.get().preferences.merge_tool;
    let tool_flag = format!("--tool={}", tool.trim());
    let mut args = vec!["mergetool", "--no-prompt"];
    if !tool.trim().is_empty() {
        if tool.trim().starts_with('-') || tool.contains(char::is_whitespace) {
            return Err(AppError::invalid("Invalid merge tool name."));
        }
        args.push(&tool_flag);
    }
    args.push("--");
    args.push(&path);
    git.run(&dir, &args).await.map_err(|e| {
        if e.detail.as_deref().unwrap_or("").contains("merge.tool")
            || e.detail.as_deref().unwrap_or("").contains("Unknown merge tool")
        {
            AppError::invalid("No merge tool is configured. Choose one in Settings › Integrations or set merge.tool in Git.")
                .with_detail(e.detail.unwrap_or_default())
        } else {
            e
        }
    })?;
    Ok(())
}

// ---------------------------------------------------------------- remotes & sync

#[tauri::command]
pub async fn git_remotes(state: State<'_, AppState>, repo: String) -> AppResult<Vec<Remote>> {
    let mut list = remote::list(&state.git()?, &repo_path(&repo)?).await?;
    for r in &mut list {
        r.fetch_url = crate::git::runner::redact_url(&r.fetch_url);
        r.push_url = crate::git::runner::redact_url(&r.push_url);
    }
    Ok(list)
}

#[tauri::command]
pub async fn git_remote_add(state: State<'_, AppState>, repo: String, name: String, url: String) -> AppResult<()> {
    remote::add(&state.git()?, &repo_path(&repo)?, name.trim(), &url).await
}

#[tauri::command]
pub async fn git_remote_set_url(state: State<'_, AppState>, repo: String, name: String, url: String) -> AppResult<()> {
    remote::set_url(&state.git()?, &repo_path(&repo)?, &name, &url).await
}

#[tauri::command]
pub async fn git_remote_remove(state: State<'_, AppState>, repo: String, name: String) -> AppResult<()> {
    remote::remove(&state.git()?, &repo_path(&repo)?, &name).await
}

#[tauri::command]
pub async fn git_remote_rename(state: State<'_, AppState>, repo: String, old: String, new: String) -> AppResult<()> {
    remote::rename(&state.git()?, &repo_path(&repo)?, &old, new.trim()).await
}

async fn remote_env(
    state: &AppState,
    git: &crate::git::Git,
    dir: &std::path::Path,
    remote_name: &str,
) -> AppResult<(Vec<(std::ffi::OsString, std::ffi::OsString)>, Option<crate::security::trampoline::TokenGuard>)> {
    let url = remote::get_url(git, dir, remote_name).await?.unwrap_or_default();
    Ok(credentials_env(state, &url, None, &format!("Connecting to {remote_name}")))
}

#[tauri::command]
pub async fn git_fetch(
    app: AppHandle,
    state: State<'_, AppState>,
    repo: String,
    remote: Option<String>,
    op_id: String,
) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let (env, _cred) = match &remote {
        Some(r) => remote_env(&state, &git, &dir, r).await?,
        None => credentials_env(&state, "", None, "Fetching all remotes"),
    };
    let (opts, _g) = progress_options(&app, &state, &op_id, ProgressKind::Fetch, env);
    remote::fetch(&git, &dir, remote.as_deref(), opts).await
}

#[tauri::command]
pub async fn git_pull(
    app: AppHandle,
    state: State<'_, AppState>,
    repo: String,
    remote: String,
    branch: Option<String>,
    strategy: PullStrategy,
    op_id: String,
) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let (env, _cred) = remote_env(&state, &git, &dir, &remote).await?;
    let (opts, _g) = progress_options(&app, &state, &op_id, ProgressKind::Pull, env);
    remote::pull(&git, &dir, &remote, branch.as_deref(), strategy, opts).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn git_push(
    app: AppHandle,
    state: State<'_, AppState>,
    repo: String,
    remote: String,
    branch: String,
    set_upstream: bool,
    force: ForceMode,
    op_id: String,
) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let (env, _cred) = remote_env(&state, &git, &dir, &remote).await?;
    let (opts, _g) = progress_options(&app, &state, &op_id, ProgressKind::Push, env);
    remote::push(&git, &dir, &remote, &branch, set_upstream, force, opts).await
}

// ---------------------------------------------------------------- stash

#[tauri::command]
pub async fn git_stash_list(state: State<'_, AppState>, repo: String) -> AppResult<Vec<stash::StashEntry>> {
    stash::list(&state.git()?, &repo_path(&repo)?).await
}

#[tauri::command]
pub async fn git_stash_push(
    state: State<'_, AppState>,
    repo: String,
    message: Option<String>,
    paths: Option<Vec<String>>,
) -> AppResult<()> {
    stash::push(&state.git()?, &repo_path(&repo)?, message.as_deref(), &paths.unwrap_or_default()).await
}

#[tauri::command]
pub async fn git_stash_apply(state: State<'_, AppState>, repo: String, index: u32, pop: bool) -> AppResult<()> {
    stash::apply(&state.git()?, &repo_path(&repo)?, index, pop).await
}

#[tauri::command]
pub async fn git_stash_drop(state: State<'_, AppState>, repo: String, index: u32) -> AppResult<()> {
    stash::drop(&state.git()?, &repo_path(&repo)?, index).await
}

#[tauri::command]
pub async fn git_stash_files(state: State<'_, AppState>, repo: String, index: u32) -> AppResult<Vec<CommitFile>> {
    stash::files(&state.git()?, &repo_path(&repo)?, index).await
}

#[tauri::command]
pub async fn git_stash_diff(state: State<'_, AppState>, repo: String, index: u32, path: String) -> AppResult<FileDiff> {
    stash::file_diff(&state.git()?, &repo_path(&repo)?, index, &path).await
}

// ---------------------------------------------------------------- tags

#[tauri::command]
pub async fn git_tags(state: State<'_, AppState>, repo: String) -> AppResult<Vec<tag::Tag>> {
    tag::list(&state.git()?, &repo_path(&repo)?).await
}

#[tauri::command]
pub async fn git_tag_create(
    state: State<'_, AppState>,
    repo: String,
    name: String,
    target: String,
    message: Option<String>,
) -> AppResult<()> {
    tag::create(&state.git()?, &repo_path(&repo)?, name.trim(), &target, message.as_deref()).await
}

#[tauri::command]
pub async fn git_tag_delete(state: State<'_, AppState>, repo: String, name: String) -> AppResult<()> {
    tag::delete(&state.git()?, &repo_path(&repo)?, &name).await
}

#[tauri::command]
pub async fn git_tag_push(
    app: AppHandle,
    state: State<'_, AppState>,
    repo: String,
    remote: String,
    name: String,
    op_id: String,
) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let (env, _cred) = remote_env(&state, &git, &dir, &remote).await?;
    let (opts, _g) = progress_options(&app, &state, &op_id, ProgressKind::Push, env);
    tag::push(&git, &dir, &remote, &name, opts).await
}

#[tauri::command]
pub async fn git_tag_delete_remote(state: State<'_, AppState>, repo: String, remote: String, name: String) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let (env, _cred) = remote_env(&state, &git, &dir, &remote).await?;
    tag::delete_remote(&git, &dir, &remote, &name, RunOptions { env, ..Default::default() }).await
}

// ---------------------------------------------------------------- worktrees & submodules

#[tauri::command]
pub async fn git_worktrees(state: State<'_, AppState>, repo: String) -> AppResult<Vec<worktree::Worktree>> {
    worktree::list(&state.git()?, &repo_path(&repo)?).await
}

#[tauri::command]
pub async fn git_worktree_add(
    state: State<'_, AppState>,
    repo: String,
    path: String,
    branch: Option<String>,
    new_branch: Option<String>,
    start: Option<String>,
) -> AppResult<()> {
    worktree::add(&state.git()?, &repo_path(&repo)?, &path, branch.as_deref(), new_branch.as_deref(), start.as_deref()).await
}

#[tauri::command]
pub async fn git_worktree_remove(state: State<'_, AppState>, repo: String, path: String, force: bool) -> AppResult<()> {
    worktree::remove(&state.git()?, &repo_path(&repo)?, &path, force).await
}

#[tauri::command]
pub async fn git_worktree_prune(state: State<'_, AppState>, repo: String) -> AppResult<()> {
    worktree::prune(&state.git()?, &repo_path(&repo)?).await
}

#[tauri::command]
pub async fn git_submodule_update(app: AppHandle, state: State<'_, AppState>, repo: String, op_id: String) -> AppResult<()> {
    let git = state.git()?;
    let dir = repo_path(&repo)?;
    let (env, _cred) = credentials_env(&state, "", None, "Updating submodules");
    let (opts, _g) = progress_options(&app, &state, &op_id, ProgressKind::Clone, env);
    repo::update_submodules(&git, &dir, opts).await
}

// ---------------------------------------------------------------- configuration

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalGitConfig {
    pub user_name: Option<String>,
    pub user_email: Option<String>,
    pub default_branch: Option<String>,
    pub editor: Option<String>,
    pub merge_tool: Option<String>,
    pub pull_rebase: Option<String>,
    pub gpg_sign: Option<String>,
    pub credential_helper: Option<String>,
}

fn config_cwd(repo: Option<&str>) -> std::path::PathBuf {
    repo.and_then(|r| repo_path(r).ok()).or_else(crate::git::validate::real_home).unwrap_or_else(|| std::path::PathBuf::from("/"))
}

#[tauri::command]
pub async fn git_config_global(state: State<'_, AppState>) -> AppResult<GlobalGitConfig> {
    use crate::git::config::ConfigScope::Global;
    let git = state.git()?;
    let cwd = config_cwd(None);
    let g = |k: &'static str| {
        let git = git.clone();
        let cwd = cwd.clone();
        async move { config::get(&git, &cwd, k, Some(Global)).await }
    };
    let (user_name, user_email, default_branch, editor, merge_tool, pull_rebase, gpg_sign, credential_helper) = tokio::try_join!(
        g("user.name"),
        g("user.email"),
        g("init.defaultBranch"),
        g("core.editor"),
        g("merge.tool"),
        g("pull.rebase"),
        g("commit.gpgsign"),
        g("credential.helper"),
    )?;
    Ok(GlobalGitConfig { user_name, user_email, default_branch, editor, merge_tool, pull_rebase, gpg_sign, credential_helper })
}

#[tauri::command]
pub async fn git_config_set(
    state: State<'_, AppState>,
    key: String,
    value: String,
    scope: config::ConfigScope,
    repo: Option<String>,
) -> AppResult<()> {
    if scope == config::ConfigScope::Local && repo.is_none() {
        return Err(AppError::invalid("A repository is required for local configuration."));
    }
    config::set(&state.git()?, &config_cwd(repo.as_deref()), &key, value.trim(), scope).await
}

#[tauri::command]
pub async fn git_config_list(state: State<'_, AppState>, repo: Option<String>) -> AppResult<Vec<config::ConfigEntry>> {
    config::list(&state.git()?, &config_cwd(repo.as_deref())).await
}

// ---------------------------------------------------------------- partial staging & history editing

/// Stage, unstage or discard individual lines of a file.
#[tauri::command]
pub async fn git_apply_lines(
    state: State<'_, AppState>,
    repo: String,
    request: crate::git::patch::LineSelectionRequest,
) -> AppResult<()> {
    crate::git::patch::apply_selection(&state.git()?, &repo_path(&repo)?, &request).await
}

#[tauri::command]
pub async fn git_rebase_onto(state: State<'_, AppState>, repo: String, upstream: String) -> AppResult<()> {
    crate::git::rebase::rebase_onto(&state.git()?, &repo_path(&repo)?, &upstream).await
}

/// Interactive rebase with a todo list prepared in the UI (oldest commit first).
#[tauri::command]
pub async fn git_rebase_interactive(
    state: State<'_, AppState>,
    repo: String,
    items: Vec<crate::git::rebase::TodoItem>,
) -> AppResult<()> {
    crate::git::rebase::interactive(&state.git()?, &repo_path(&repo)?, &items).await
}
