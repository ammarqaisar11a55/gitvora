//! Application error type shared by every Tauri command.
//!
//! Errors are serialized to the frontend as `{ kind, message, detail }` so the UI
//! can react to specific failure classes (rejected pushes, divergent branches,
//! authentication problems, …) instead of pattern-matching strings itself.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// Git exited with an unclassified error.
    Git,
    /// The git executable could not be found.
    GitNotFound,
    /// Path is not a Git repository.
    NotRepository,
    /// Remote rejected the push because it contains work we do not have.
    NonFastForward,
    /// Local and remote branches diverged and git needs a reconciliation strategy.
    Divergent,
    /// Authentication with the remote failed.
    Authentication,
    /// SSH host key is unknown or changed.
    HostKey,
    /// The operation stopped because of merge conflicts.
    Conflict,
    /// Uncommitted local changes would be overwritten by the operation.
    LocalChangesOverwritten,
    /// Network problem (DNS, connection refused, timeout).
    Network,
    /// Remote repository does not exist or is not accessible.
    RepositoryNotFound,
    /// Current branch has no upstream configured.
    NoUpstream,
    /// Nothing to commit.
    NothingToCommit,
    /// A commit hook failed.
    HookFailed,
    /// The user cancelled the operation.
    Cancelled,
    /// Input validation failed.
    InvalidInput,
    /// Requested item does not exist.
    NotFound,
    /// Filesystem / IO error.
    Io,
    /// HTTP / hosting API error.
    Api,
    /// Secure credential storage problem.
    Credentials,
    /// Anything else.
    Internal,
}

#[derive(Debug, Clone, Serialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("{message}")]
pub struct AppError {
    pub kind: ErrorKind,
    pub message: String,
    /// Raw output (for example git's stderr). Never contains credentials.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self { kind, message: message.into(), detail: None }
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        let d = detail.into();
        if !d.trim().is_empty() {
            self.detail = Some(d);
        }
        self
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::InvalidInput, message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::NotFound, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Internal, message)
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Io, message)
    }

    pub fn api(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Api, message)
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::io(e.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::internal(format!("JSON error: {e}"))
    }
}

impl From<reqwest::Error> for AppError {
    fn from(e: reqwest::Error) -> Self {
        if e.is_connect() || e.is_timeout() {
            AppError::new(ErrorKind::Network, format!("Network error: {e}"))
        } else {
            AppError::api(format!("Request failed: {e}"))
        }
    }
}

impl From<tauri::Error> for AppError {
    fn from(e: tauri::Error) -> Self {
        AppError::internal(e.to_string())
    }
}
