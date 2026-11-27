//! GitHub accounts, repositories and pull requests.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use super::{progress_options, repo_path, AppState};
use crate::error::{AppError, AppResult, ErrorKind};
use crate::git::progress::ProgressKind;
use crate::git::remote::{self, ForceMode};
use crate::github::api::{GitHubClient, Organization, PullRequest, Repository};
use crate::github::{oauth, Endpoint};
use crate::providers::{self, ProviderKind};
use crate::security::credentials;
use crate::settings::{now, Account};

fn endpoint_for(enterprise: Option<&str>) -> AppResult<Endpoint> {
    match enterprise.map(str::trim).filter(|s| !s.is_empty()) {
        Some(addr) => Endpoint::enterprise(addr),
        None => Ok(Endpoint::dotcom()),
    }
}

fn client_id(state: &AppState) -> AppResult<String> {
    let pref = state.settings.get().preferences.github_client_id;
    if !pref.trim().is_empty() {
        return Ok(pref.trim().to_string());
    }
    oauth::builtin_client_id().map(String::from).ok_or_else(|| {
        AppError::invalid(
            "Browser sign-in needs a GitHub OAuth App client id. Add one in Settings › Accounts, or sign in with a personal access token.",
        )
    })
}

async fn token_for(account: &Account) -> AppResult<String> {
    credentials::get_token(&account.id).await?.ok_or_else(|| {
        AppError::new(ErrorKind::Authentication, format!("No saved credentials for {}. Please sign in again.", account.login))
    })
}

/// Verify a token, store it in the keyring and record the account.
async fn register_account(state: &AppState, endpoint: &Endpoint, token: &str) -> AppResult<Account> {
    let client = GitHubClient::new(&state.http, &endpoint.api_url, token);
    let user = client.current_user().await?;
    let email = match user.email.clone() {
        Some(e) => Some(e),
        None => client.primary_email().await,
    };
    let host = url::Url::parse(&endpoint.web_url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
    let id = format!("{}@{}", user.login.to_ascii_lowercase(), host.to_ascii_lowercase());
    credentials::store_token(&id, token).await?;
    let account = Account {
        id: id.clone(),
        kind: if endpoint.enterprise { "enterprise".into() } else { "github".into() },
        web_url: endpoint.web_url.clone(),
        api_url: endpoint.api_url.clone(),
        login: user.login,
        name: user.name,
        email,
        avatar_url: user.avatar_url,
        added_at: now(),
    };
    let saved = account.clone();
    state.settings.update(move |s| {
        s.accounts.retain(|a| a.id != id);
        s.accounts.push(account);
    })?;
    Ok(saved)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStart {
    pub user_code: String,
    pub verification_uri: String,
    pub device_code: String,
    pub interval: u64,
    pub expires_in: u64,
}

#[tauri::command]
pub async fn github_device_start(state: State<'_, AppState>, enterprise: Option<String>) -> AppResult<DeviceFlowStart> {
    let endpoint = endpoint_for(enterprise.as_deref())?;
    let cid = client_id(&state)?;
    let code = oauth::start(&state.http, &endpoint, &cid).await?;
    Ok(DeviceFlowStart {
        user_code: code.user_code,
        verification_uri: code.verification_uri,
        device_code: code.device_code,
        interval: code.interval,
        expires_in: code.expires_in,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowComplete {
    pub device_code: String,
    pub interval: u64,
    pub expires_in: u64,
    pub enterprise: Option<String>,
    pub op_id: String,
}

#[tauri::command]
pub async fn github_device_complete(state: State<'_, AppState>, request: DeviceFlowComplete) -> AppResult<Account> {
    let endpoint = endpoint_for(request.enterprise.as_deref())?;
    let cid = client_id(&state)?;
    let code = oauth::DeviceCode {
        device_code: request.device_code,
        user_code: String::new(),
        verification_uri: String::new(),
        expires_in: request.expires_in,
        interval: request.interval,
    };
    let cancel = state.ops.register(&request.op_id);
    let res = oauth::poll(&state.http, &endpoint, &cid, &code, cancel).await;
    state.ops.finish(&request.op_id);
    let token = res?;
    register_account(&state, &endpoint, &token).await
}

#[tauri::command]
pub async fn github_sign_in_token(state: State<'_, AppState>, token: String, enterprise: Option<String>) -> AppResult<Account> {
    let token = token.trim();
    if token.is_empty() || token.contains(char::is_whitespace) {
        return Err(AppError::invalid("Paste a valid personal access token."));
    }
    let endpoint = endpoint_for(enterprise.as_deref())?;
    register_account(&state, &endpoint, token).await
}

#[tauri::command]
pub async fn github_sign_out(state: State<'_, AppState>, account_id: String) -> AppResult<()> {
    credentials::delete_token(&account_id).await?;
    state.settings.update(|s| s.accounts.retain(|a| a.id != account_id))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    pub account_id: String,
    /// `ok`, `missingToken`, `invalid`, `offline`, `keyringUnavailable`.
    pub status: String,
    pub message: Option<String>,
}

/// Check every account's token and refresh profile data.
#[tauri::command]
pub async fn github_check_accounts(state: State<'_, AppState>) -> AppResult<Vec<AccountStatus>> {
    let mut statuses = Vec::new();
    for account in state.accounts() {
        let token = match credentials::get_token(&account.id).await {
            Ok(Some(t)) => t,
            Ok(None) => {
                statuses.push(AccountStatus { account_id: account.id, status: "missingToken".into(), message: None });
                continue;
            }
            Err(e) => {
                statuses.push(AccountStatus {
                    account_id: account.id,
                    status: "keyringUnavailable".into(),
                    message: Some(e.message),
                });
                continue;
            }
        };
        let client = GitHubClient::new(&state.http, &account.api_url, &token);
        match client.current_user().await {
            Ok(user) => {
                let id = account.id.clone();
                state.settings.update(move |s| {
                    if let Some(a) = s.accounts.iter_mut().find(|a| a.id == id) {
                        a.name = user.name;
                        a.avatar_url = user.avatar_url;
                    }
                })?;
                statuses.push(AccountStatus { account_id: account.id, status: "ok".into(), message: None });
            }
            Err(e) if e.kind == ErrorKind::Authentication => {
                statuses.push(AccountStatus { account_id: account.id, status: "invalid".into(), message: Some(e.message) })
            }
            Err(e) => statuses.push(AccountStatus { account_id: account.id, status: "offline".into(), message: Some(e.message) }),
        }
    }
    Ok(statuses)
}

#[tauri::command]
pub async fn github_repositories(state: State<'_, AppState>, account_id: String) -> AppResult<Vec<Repository>> {
    let account = state.account(&account_id)?;
    let token = token_for(&account).await?;
    GitHubClient::new(&state.http, &account.api_url, &token).repositories(2000).await
}

#[tauri::command]
pub async fn github_organizations(state: State<'_, AppState>, account_id: String) -> AppResult<Vec<Organization>> {
    let account = state.account(&account_id)?;
    let token = token_for(&account).await?;
    GitHubClient::new(&state.http, &account.api_url, &token).organizations().await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRequest {
    pub repo: String,
    pub account_id: String,
    pub organization: Option<String>,
    pub name: String,
    pub description: String,
    pub private: bool,
    /// Remote name to create (default `origin`).
    pub remote: Option<String>,
    pub op_id: String,
}

/// Create a repository on GitHub, add it as a remote and push the current branch.
#[tauri::command]
pub async fn github_publish(app: AppHandle, state: State<'_, AppState>, request: PublishRequest) -> AppResult<Repository> {
    let git = state.git()?;
    let dir = repo_path(&request.repo)?;
    let account = state.account(&request.account_id)?;
    let token = token_for(&account).await?;
    let name = request.name.trim();
    if name.is_empty() || name.contains('/') || name.contains(char::is_whitespace) {
        return Err(AppError::invalid("Repository names can't contain spaces or slashes."));
    }
    let remote_name = request.remote.as_deref().unwrap_or("origin");
    if remote::get_url(&git, &dir, remote_name).await?.is_some() {
        return Err(AppError::invalid(format!("This repository already has a remote named “{remote_name}”.")));
    }
    // Require at least one commit so there is something to push.
    if !crate::git::ops::has_head(&git, &dir).await {
        return Err(AppError::invalid("Create a commit before publishing the repository."));
    }
    let client = GitHubClient::new(&state.http, &account.api_url, &token);
    let org = request.organization.as_deref().filter(|o| !o.is_empty() && *o != account.login);
    let created = client.create_repository(org, name, request.description.trim(), request.private).await?;
    remote::add(&git, &dir, remote_name, &created.clone_url).await?;
    let branch = git.run_text(&dir, &["symbolic-ref", "--short", "HEAD"]).await?.trim().to_string();
    let (env, _cred) = super::credentials_env(&state, &created.clone_url, Some(&account.id), "Publishing repository");
    let (opts, _g) = progress_options(&app, &state, &request.op_id, ProgressKind::Push, env);
    remote::push(&git, &dir, remote_name, &branch, true, ForceMode::None, opts).await?;
    Ok(created)
}

/// Owner/name + account for a repository's GitHub remote (prefers `origin`).
async fn github_target(
    state: &AppState,
    dir: &std::path::Path,
    remote_name: Option<&str>,
) -> AppResult<(Account, String, String)> {
    let git = state.git()?;
    let remotes = remote::list(&git, dir).await?;
    let enterprise = state.enterprise_hosts();
    let preferred = remote_name.unwrap_or("origin");
    let chosen = remotes
        .iter()
        .find(|r| r.name == preferred)
        .or_else(|| remotes.first())
        .ok_or_else(|| AppError::not_found("This repository has no remote."))?;
    let hosted = providers::parse_remote(&chosen.fetch_url, &enterprise)
        .filter(|h| matches!(h.kind, ProviderKind::GitHub | ProviderKind::GitHubEnterprise))
        .ok_or_else(|| AppError::invalid("This repository is not hosted on GitHub."))?;
    let account = state
        .account_for_host(&hosted.host)
        .ok_or_else(|| AppError::new(ErrorKind::Authentication, format!("Sign in to {} to use this feature.", hosted.host)))?;
    Ok((account, hosted.owner, hosted.name))
}

#[tauri::command]
pub async fn github_repository(state: State<'_, AppState>, repo: String) -> AppResult<Repository> {
    let dir = repo_path(&repo)?;
    let (account, owner, name) = github_target(&state, &dir, None).await?;
    let token = token_for(&account).await?;
    GitHubClient::new(&state.http, &account.api_url, &token).repository(&owner, &name).await
}

#[tauri::command]
pub async fn github_pull_requests(
    state: State<'_, AppState>,
    repo: String,
    pr_state: Option<String>,
    with_checks: Option<bool>,
) -> AppResult<Vec<PullRequest>> {
    let dir = repo_path(&repo)?;
    let (account, owner, name) = github_target(&state, &dir, None).await?;
    let token = token_for(&account).await?;
    let client = GitHubClient::new(&state.http, &account.api_url, &token);
    let mut prs = client.pull_requests(&owner, &name, pr_state.as_deref().unwrap_or("open")).await?;
    if with_checks.unwrap_or(false) {
        for pr in prs.iter_mut().take(20) {
            pr.checks = client.commit_checks(&owner, &name, &pr.head_sha).await;
        }
    }
    Ok(prs)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePullRequest {
    pub repo: String,
    pub title: String,
    pub body: String,
    pub head: String,
    pub base: String,
    pub draft: bool,
}

#[tauri::command]
pub async fn github_create_pull_request(state: State<'_, AppState>, request: CreatePullRequest) -> AppResult<PullRequest> {
    if request.title.trim().is_empty() {
        return Err(AppError::invalid("A pull request title is required."));
    }
    crate::git::validate::ref_name(&request.head)?;
    crate::git::validate::ref_name(&request.base)?;
    let dir = repo_path(&request.repo)?;
    let (account, owner, name) = github_target(&state, &dir, None).await?;
    let token = token_for(&account).await?;
    GitHubClient::new(&state.http, &account.api_url, &token)
        .create_pull_request(&owner, &name, request.title.trim(), &request.body, &request.head, &request.base, request.draft)
        .await
}
