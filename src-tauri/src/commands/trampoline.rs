//! App side of the credential trampoline: answers git / ssh prompts from
//! signed-in accounts and the keyring, or asks the user.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::oneshot;

use super::AppState;
use crate::error::AppResult;
use crate::security::credentials;
use crate::security::trampoline::{classify_prompt, parse_credential_input, Handler, OperationContext, PromptKind, Request};

pub const PROMPT_EVENT: &str = "trampoline-prompt";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptEvent {
    pub id: u64,
    /// `credentials`, `password`, `passphrase`, `hostKey` or `text`.
    pub kind: String,
    pub title: String,
    pub message: String,
    pub host: Option<String>,
    pub username: Option<String>,
    pub operation: String,
    /// Offer a "remember" checkbox.
    pub can_remember: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PromptResponse {
    pub username: Option<String>,
    pub password: Option<String>,
    pub remember: bool,
    pub accept: bool,
}

/// Pending prompts and short-lived state shared by trampoline requests.
#[derive(Default)]
pub struct PromptHub {
    next: AtomicU64,
    pending: Mutex<HashMap<u64, oneshot::Sender<Option<PromptResponse>>>>,
    /// Password typed together with a username, waiting for git's password prompt.
    pending_passwords: Mutex<HashMap<String, String>>,
    /// Hosts whose credentials the user asked to remember (saved on `store`).
    remember: Mutex<HashSet<String>>,
    /// Prompts already answered from the keyring in an operation.
    answered: Mutex<HashSet<String>>,
}

fn generic_key(protocol: &str, host: &str) -> String {
    format!("{protocol}://{host}")
}

fn keyring_id(key: &str) -> String {
    format!("git:{key}")
}

async fn ask(app: &AppHandle, hub: &PromptHub, mut event: PromptEvent) -> Option<PromptResponse> {
    let id = hub.next.fetch_add(1, Ordering::SeqCst) + 1;
    event.id = id;
    let (tx, rx) = oneshot::channel();
    hub.pending.lock().unwrap().insert(id, tx);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    let _ = app.emit(PROMPT_EVENT, &event);
    let res = tokio::time::timeout(Duration::from_secs(600), rx).await;
    hub.pending.lock().unwrap().remove(&id);
    match res {
        Ok(Ok(r)) => r,
        _ => None,
    }
}

fn base_event(kind: &str, ctx: &OperationContext) -> PromptEvent {
    PromptEvent {
        id: 0,
        kind: kind.into(),
        title: String::new(),
        message: String::new(),
        host: None,
        username: None,
        operation: ctx.title.clone(),
        can_remember: true,
    }
}

async fn stored_generic(key: &str) -> Option<(String, String)> {
    let secret = credentials::get_token(&keyring_id(key)).await.ok().flatten()?;
    let (user, pass) = secret.split_once('\n')?;
    Some((user.to_string(), pass.to_string()))
}

async fn handle(app: AppHandle, req: Request, ctx: OperationContext) -> Option<String> {
    let state = app.state::<AppState>();
    let hub = app.state::<Arc<PromptHub>>();
    match req {
        Request::Credential { operation, input } => {
            let fields = parse_credential_input(&input);
            let protocol = fields.get("protocol").cloned().unwrap_or_default();
            let host = fields.get("host").map(|h| h.split(':').next().unwrap_or(h).to_ascii_lowercase()).unwrap_or_default();
            if host.is_empty() || !(protocol == "https" || protocol == "http") {
                return Some(String::new());
            }
            let key = generic_key(&protocol, &host);
            match operation.as_str() {
                "get" => {
                    if let Some(account) = state.account_for_host(&host) {
                        if let Ok(Some(token)) = credentials::get_token(&account.id).await {
                            return Some(format!("username={}\npassword={}\n", account.login, token));
                        }
                    }
                    if let Some((u, p)) = stored_generic(&key).await {
                        return Some(format!("username={u}\npassword={p}\n"));
                    }
                    Some(String::new())
                }
                "store" => {
                    if state.account_for_host(&host).is_some() {
                        return Some(String::new());
                    }
                    let wanted = hub.remember.lock().unwrap().remove(&host);
                    let known = state.settings.get().saved_credentials.contains(&key);
                    if let (true, Some(u), Some(p)) = (wanted || known, fields.get("username"), fields.get("password")) {
                        if credentials::store_token(&keyring_id(&key), &format!("{u}\n{p}")).await.is_ok() {
                            let k = key.clone();
                            let _ = state.settings.update(move |s| {
                                if !s.saved_credentials.contains(&k) {
                                    s.saved_credentials.push(k);
                                }
                            });
                        }
                    }
                    Some(String::new())
                }
                "erase" => {
                    if state.settings.get().saved_credentials.contains(&key) {
                        let _ = credentials::delete_token(&keyring_id(&key)).await;
                        let k = key.clone();
                        let _ = state.settings.update(move |s| s.saved_credentials.retain(|x| x != &k));
                        log::info!("Removed rejected credentials for {host}");
                    }
                    Some(String::new())
                }
                _ => Some(String::new()),
            }
        }
        Request::Askpass { prompt } => match classify_prompt(&prompt) {
            PromptKind::Username { host } => {
                if let Some(a) = state.account_for_host(&host) {
                    return Some(a.login);
                }
                let mut ev = base_event("credentials", &ctx);
                ev.title = format!("Sign in to {host}");
                ev.message = format!("{host} requires a username and password (or access token).");
                ev.host = Some(host.clone());
                let r = ask(&app, &hub, ev).await?;
                let user = r.username.filter(|u| !u.is_empty())?;
                if let Some(p) = r.password {
                    hub.pending_passwords.lock().unwrap().insert(host.clone(), p);
                }
                if r.remember {
                    hub.remember.lock().unwrap().insert(host);
                }
                Some(user)
            }
            PromptKind::Password { host, username } => {
                if let Some(a) = state.account_for_host(&host) {
                    if let Ok(Some(token)) = credentials::get_token(&a.id).await {
                        if hub.answered.lock().unwrap().insert(format!("{}:{host}", ctx.id)) {
                            return Some(token);
                        }
                    }
                }
                if let Some(p) = hub.pending_passwords.lock().unwrap().remove(&host) {
                    return Some(p);
                }
                let mut ev = base_event("password", &ctx);
                ev.title = format!("Password for {host}");
                ev.message = match &username {
                    Some(u) => format!("Enter the password or access token for {u} on {host}."),
                    None => format!("Enter the password or access token for {host}."),
                };
                ev.host = Some(host.clone());
                ev.username = username;
                let r = ask(&app, &hub, ev).await?;
                if r.remember {
                    hub.remember.lock().unwrap().insert(host);
                }
                r.password
            }
            PromptKind::SshPassphrase { key } => {
                let id = format!("ssh-passphrase:{key}");
                let first = hub.answered.lock().unwrap().insert(format!("{}:{id}", ctx.id));
                if first {
                    if let Ok(Some(p)) = credentials::get_token(&id).await {
                        return Some(p);
                    }
                } else {
                    // Asked again in the same operation: the stored passphrase was wrong.
                    let _ = credentials::delete_token(&id).await;
                }
                let mut ev = base_event("passphrase", &ctx);
                ev.title = "SSH key passphrase".into();
                ev.message = format!("Enter the passphrase for the SSH key {key}.");
                let r = ask(&app, &hub, ev).await?;
                let pass = r.password?;
                if r.remember {
                    let _ = credentials::store_token(&id, &pass).await;
                }
                Some(pass)
            }
            PromptKind::SshHostKey { text } => {
                let mut ev = base_event("hostKey", &ctx);
                ev.title = "Unknown SSH host".into();
                ev.message = text;
                ev.can_remember = false;
                let r = ask(&app, &hub, ev).await;
                Some(if r.map(|r| r.accept).unwrap_or(false) { "yes".into() } else { "no".into() })
            }
            PromptKind::SshPassword { target } => {
                let mut ev = base_event("password", &ctx);
                ev.title = format!("Password for {target}");
                ev.message = format!("Enter the SSH password for {target}.");
                ev.can_remember = false;
                ask(&app, &hub, ev).await?.password
            }
            PromptKind::Other { text } => {
                let mut ev = base_event("text", &ctx);
                ev.title = "Git needs your input".into();
                ev.message = text;
                ev.can_remember = false;
                ask(&app, &hub, ev).await?.password
            }
        },
    }
}

pub fn handler(app: AppHandle) -> Handler {
    Arc::new(move |req, ctx| {
        let app = app.clone();
        Box::pin(async move { handle(app, req, ctx).await })
    })
}

#[tauri::command]
pub async fn trampoline_respond(hub: State<'_, Arc<PromptHub>>, id: u64, response: Option<PromptResponse>) -> AppResult<()> {
    if let Some(tx) = hub.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(response);
    }
    Ok(())
}

#[tauri::command]
pub async fn saved_credentials(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    Ok(state.settings.get().saved_credentials)
}

#[tauri::command]
pub async fn remove_saved_credential(state: State<'_, AppState>, key: String) -> AppResult<()> {
    credentials::delete_token(&keyring_id(&key)).await?;
    state.settings.update(|s| s.saved_credentials.retain(|k| k != &key))
}
