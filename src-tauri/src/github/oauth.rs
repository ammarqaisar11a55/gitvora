//! OAuth device authorization flow (RFC 8628) for GitHub.
//!
//! The device flow needs only a public client id — no client secret is
//! embedded. The user enters a short code in their system browser.

use std::time::Duration;

use reqwest::{header, Client};
use serde::{Deserialize, Serialize};
use tokio::sync::oneshot;

use super::api::USER_AGENT;
use super::Endpoint;
use crate::error::{AppError, AppResult, ErrorKind};

/// Scopes needed to clone/push private repositories, read orgs and open PRs.
pub const SCOPES: &str = "repo read:org read:user user:email workflow";

/// Client id compiled in at build time (`GITVORA_GITHUB_CLIENT_ID`). It is a
/// public identifier, not a secret. Users may override it in Settings.
pub fn builtin_client_id() -> Option<&'static str> {
    option_env!("GITVORA_GITHUB_CLIENT_ID").filter(|s| !s.is_empty())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    #[serde(alias = "device_code")]
    pub device_code: String,
    #[serde(alias = "user_code")]
    pub user_code: String,
    #[serde(alias = "verification_uri")]
    pub verification_uri: String,
    #[serde(alias = "expires_in")]
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
    interval: Option<u64>,
}

pub async fn start(http: &Client, endpoint: &Endpoint, client_id: &str) -> AppResult<DeviceCode> {
    let resp = http
        .post(format!("{}/login/device/code", endpoint.web_url))
        .header(header::ACCEPT, "application/json")
        .header(header::USER_AGENT, USER_AGENT)
        .form(&[("client_id", client_id), ("scope", SCOPES)])
        .send()
        .await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(AppError::api(format!("Could not start sign-in ({status}). Is device flow enabled for this OAuth app?"))
            .with_detail(text));
    }
    let code: DeviceCode = resp.json().await?;
    if !code.verification_uri.starts_with("https://") {
        return Err(AppError::api("Unexpected verification URL from server"));
    }
    Ok(code)
}

/// Poll until the user authorizes, the code expires, or `cancel` fires.
pub async fn poll(
    http: &Client,
    endpoint: &Endpoint,
    client_id: &str,
    code: &DeviceCode,
    mut cancel: oneshot::Receiver<()>,
) -> AppResult<String> {
    let mut interval = code.interval.max(5);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(code.expires_in.max(60));
    loop {
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(interval)) => {}
            r = &mut cancel => {
                if r.is_ok() {
                    return Err(AppError::new(ErrorKind::Cancelled, "Sign-in cancelled"));
                }
                // Sender dropped: keep polling.
                tokio::time::sleep(Duration::from_secs(interval)).await;
            }
        }
        if tokio::time::Instant::now() > deadline {
            return Err(AppError::new(ErrorKind::Authentication, "The sign-in code expired. Please try again."));
        }
        let resp: TokenResponse = http
            .post(format!("{}/login/oauth/access_token", endpoint.web_url))
            .header(header::ACCEPT, "application/json")
            .header(header::USER_AGENT, USER_AGENT)
            .form(&[
                ("client_id", client_id),
                ("device_code", code.device_code.as_str()),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ])
            .send()
            .await?
            .json()
            .await?;
        if let Some(token) = resp.access_token {
            return Ok(token);
        }
        match resp.error.as_deref() {
            Some("authorization_pending") => {}
            Some("slow_down") => interval = resp.interval.unwrap_or(interval + 5),
            Some("expired_token") => {
                return Err(AppError::new(ErrorKind::Authentication, "The sign-in code expired. Please try again."))
            }
            Some("access_denied") => return Err(AppError::new(ErrorKind::Cancelled, "Sign-in was denied in the browser.")),
            Some(other) => {
                return Err(AppError::new(ErrorKind::Authentication, resp.error_description.unwrap_or_else(|| other.to_string())))
            }
            None => return Err(AppError::api("Unexpected response from GitHub")),
        }
    }
}
