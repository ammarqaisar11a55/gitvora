//! Access tokens live in the desktop's Secret Service (GNOME Keyring, KWallet,
//! KeePassXC, …) via the `keyring` crate. Nothing secret is written to disk by
//! Gitvora itself.

use crate::error::{AppError, AppResult, ErrorKind};

const SERVICE: &str = "io.github.ammarqaisar11a55.gitvora";

fn entry(account_id: &str) -> AppResult<keyring::Entry> {
    keyring::Entry::new(SERVICE, account_id).map_err(map_err)
}

fn map_err(e: keyring::Error) -> AppError {
    AppError::new(
        ErrorKind::Credentials,
        "The system keyring is not available. Install and unlock a Secret Service provider (for example GNOME Keyring or KWallet).",
    )
    .with_detail(e.to_string())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::internal(format!("keyring task failed: {e}")))?
}

pub async fn store_token(account_id: &str, token: &str) -> AppResult<()> {
    let id = account_id.to_string();
    let token = token.to_string();
    blocking(move || entry(&id)?.set_password(&token).map_err(map_err)).await
}

pub async fn get_token(account_id: &str) -> AppResult<Option<String>> {
    let id = account_id.to_string();
    blocking(move || match entry(&id)?.get_password() {
        Ok(t) => Ok(Some(t)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(map_err(e)),
    })
    .await
}

pub async fn delete_token(account_id: &str) -> AppResult<()> {
    let id = account_id.to_string();
    blocking(move || match entry(&id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(map_err(e)),
    })
    .await
}

/// Whether the Secret Service can be reached (used for diagnostics).
pub async fn available() -> bool {
    blocking(|| match entry("gitvora-probe")?.get_password() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(true),
        Err(e) => Err(map_err(e)),
    })
    .await
    .unwrap_or(false)
}
