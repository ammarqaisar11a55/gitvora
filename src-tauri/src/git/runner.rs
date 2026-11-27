//! Safe execution of the git CLI.
//!
//! Every git invocation goes through [`Git::run`]. Arguments are passed as a
//! vector directly to the process (never through a shell), stdin is closed
//! unless input is provided, interactive prompts are disabled and the process is
//! killed if the caller cancels or drops the future.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::oneshot;

use crate::error::{AppError, AppResult, ErrorKind};

/// Callback invoked with each stderr segment (split on `\r` and `\n`).
pub type LineSink = Arc<dyn Fn(&str) + Send + Sync>;

/// Maximum stdout we buffer for a single command (protects against runaway output).
const MAX_OUTPUT_BYTES: usize = 256 * 1024 * 1024;

#[derive(Default)]
pub struct RunOptions {
    /// Data written to the process' stdin.
    pub stdin: Option<Vec<u8>>,
    /// Exit codes other than 0 that should not be treated as failure.
    pub ok_codes: Vec<i32>,
    /// Additional environment variables.
    pub env: Vec<(OsString, OsString)>,
    /// Receives stderr segments as they are produced (used for progress).
    pub on_stderr: Option<LineSink>,
    /// Resolves when the caller wants to cancel the process.
    pub cancel: Option<oneshot::Receiver<()>>,
    /// Do not take optional locks (safe for read-only commands such as status).
    pub no_optional_locks: bool,
}

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub stdout: Vec<u8>,
    pub stderr: String,
    pub code: i32,
}

impl GitOutput {
    pub fn stdout_str(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

#[derive(Debug, Clone)]
pub struct Git {
    exe: PathBuf,
    version: String,
}

impl Git {
    /// Locate git. `GITVORA_GIT_PATH` overrides the `PATH` lookup.
    pub fn discover() -> AppResult<Self> {
        let exe = match std::env::var_os("GITVORA_GIT_PATH") {
            Some(p) if !p.is_empty() => PathBuf::from(p),
            _ => which::which("git")
                .map_err(|_| AppError::new(ErrorKind::GitNotFound, "Git is not installed or could not be found on PATH."))?,
        };
        let out = std::process::Command::new(&exe)
            .arg("--version")
            .stdin(Stdio::null())
            .output()
            .map_err(|e| AppError::new(ErrorKind::GitNotFound, format!("Unable to run git at {}: {e}", exe.display())))?;
        if !out.status.success() {
            return Err(AppError::new(ErrorKind::GitNotFound, "`git --version` failed"));
        }
        let version = String::from_utf8_lossy(&out.stdout).trim().trim_start_matches("git version ").to_string();
        Ok(Self { exe, version })
    }

    pub fn exe(&self) -> &Path {
        &self.exe
    }

    pub fn version(&self) -> &str {
        &self.version
    }

    /// Run git and fail on a non-zero exit code.
    pub async fn run(&self, cwd: &Path, args: &[&str]) -> AppResult<GitOutput> {
        self.run_with(cwd, args, RunOptions::default()).await
    }

    /// Run git and return stdout as a (lossy) UTF-8 string.
    pub async fn run_text(&self, cwd: &Path, args: &[&str]) -> AppResult<String> {
        Ok(self.run(cwd, args).await?.stdout_str())
    }

    pub async fn run_with(&self, cwd: &Path, args: &[&str], opts: RunOptions) -> AppResult<GitOutput> {
        let mut cmd = Command::new(&self.exe);
        cmd.current_dir(cwd)
            .args(args)
            .stdin(if opts.stdin.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        apply_base_env(&mut cmd);
        if opts.no_optional_locks {
            cmd.env("GIT_OPTIONAL_LOCKS", "0");
        }
        for (k, v) in &opts.env {
            cmd.env(k, v);
        }

        log::debug!("git {}", redact_args(args));
        let mut child = cmd.spawn().map_err(|e| AppError::new(ErrorKind::GitNotFound, format!("Failed to start git: {e}")))?;

        if let Some(input) = opts.stdin {
            if let Some(mut stdin) = child.stdin.take() {
                tokio::spawn(async move {
                    let _ = stdin.write_all(&input).await;
                    let _ = stdin.shutdown().await;
                });
            }
        }

        let mut stdout = child.stdout.take().expect("stdout piped");
        let stderr = child.stderr.take().expect("stderr piped");
        let stdout_task = tokio::spawn(async move {
            let mut buf = Vec::new();
            let mut chunk = [0u8; 64 * 1024];
            loop {
                match stdout.read(&mut chunk).await {
                    Ok(0) => break,
                    Ok(n) => {
                        if buf.len() + n > MAX_OUTPUT_BYTES {
                            return Err(());
                        }
                        buf.extend_from_slice(&chunk[..n]);
                    }
                    Err(_) => break,
                }
            }
            Ok(buf)
        });
        let sink = opts.on_stderr.clone();
        let stderr_task = tokio::spawn(read_stderr(stderr, sink));

        let cancel = async move {
            match opts.cancel {
                Some(rx) => {
                    if rx.await.is_err() {
                        std::future::pending::<()>().await;
                    }
                }
                None => std::future::pending::<()>().await,
            }
        };

        let status = tokio::select! {
            s = child.wait() => s.map_err(|e| AppError::io(format!("git process error: {e}")))?,
            _ = cancel => {
                let _ = child.kill().await;
                return Err(AppError::new(ErrorKind::Cancelled, "Operation cancelled"));
            }
        };

        let stdout = stdout_task
            .await
            .map_err(|_| AppError::internal("stdout reader panicked"))?
            .map_err(|_| AppError::internal("git produced too much output"))?;
        let stderr = stderr_task.await.unwrap_or_default();

        // Killed by a signal (no exit code) is reported as -1.
        let code = status.code().unwrap_or(-1);
        let output = GitOutput { stdout, stderr, code };
        if code == 0 || opts.ok_codes.contains(&code) {
            Ok(output)
        } else {
            Err(classify_error(args, &output))
        }
    }
}

/// Environment applied to every git process.
fn apply_base_env(cmd: &mut Command) {
    // Never block waiting for terminal input.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    // Keep messages in English so error classification works, but leave LC_CTYPE alone.
    cmd.env("LC_MESSAGES", "C");
    cmd.env("LANGUAGE", "C");
    // Don't let git launch a pager or interactive editor.
    cmd.env("GIT_PAGER", "cat");
    cmd.env("GIT_EDITOR", "true");
    // Inside a strictly confined snap, $HOME points at the snap's private
    // directory. Use the user's real home so ~/.gitconfig and friends are honoured.
    if let Some(real_home) = std::env::var_os("SNAP_REAL_HOME") {
        if !real_home.is_empty() {
            cmd.env("HOME", real_home);
        }
    }
}

async fn read_stderr(mut stderr: tokio::process::ChildStderr, sink: Option<LineSink>) -> String {
    let mut kept = String::new();
    let mut pending = Vec::<u8>::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = match stderr.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        for &b in &chunk[..n] {
            if b == b'\r' || b == b'\n' {
                let line = String::from_utf8_lossy(&pending).into_owned();
                pending.clear();
                if let Some(s) = &sink {
                    if !line.trim().is_empty() {
                        s(&line);
                    }
                }
                // Carriage-return terminated segments are transient progress updates.
                if b == b'\n' && kept.len() < 1024 * 1024 {
                    kept.push_str(&line);
                    kept.push('\n');
                }
            } else {
                pending.push(b);
            }
        }
    }
    if !pending.is_empty() {
        let line = String::from_utf8_lossy(&pending).into_owned();
        if let Some(s) = &sink {
            s(&line);
        }
        kept.push_str(&line);
    }
    kept
}

/// Hide anything that looks like credentials embedded in URLs before logging.
pub fn redact_args(args: &[&str]) -> String {
    args.iter().map(|a| redact_url(a)).collect::<Vec<_>>().join(" ")
}

pub fn redact_url(s: &str) -> String {
    if let Some(scheme_end) = s.find("://") {
        let after = &s[scheme_end + 3..];
        let host_end = after.find('/').unwrap_or(after.len());
        if let Some(at) = after[..host_end].rfind('@') {
            return format!("{}://***@{}", &s[..scheme_end], &after[at + 1..]);
        }
    }
    s.to_string()
}

/// Map git's stderr to a meaningful error kind and message.
pub fn classify_error(args: &[&str], out: &GitOutput) -> AppError {
    let stderr = out.stderr.trim();
    // Some messages ("nothing to commit", "CONFLICT (content)") are printed on stdout.
    let stdout_tail =
        if out.stdout.len() <= 64 * 1024 { String::from_utf8_lossy(&out.stdout).into_owned() } else { String::new() };
    let lower = format!("{stderr}\n{stdout_tail}").to_ascii_lowercase();
    let has = |needle: &str| lower.contains(needle);

    let (kind, message): (ErrorKind, String) = if has("not a git repository") {
        (ErrorKind::NotRepository, "This folder is not a Git repository.".into())
    } else if has("need to specify how to reconcile divergent branches")
        || has("not possible to fast-forward")
        || has("diverging branches can't be fast-forwarded")
    {
        (
            ErrorKind::Divergent,
            "Your branch and the remote branch have diverged. Choose to merge or rebase to combine them.".into(),
        )
    } else if (has("[rejected]") || has("! [remote rejected]") || has("failed to push some refs"))
        && (has("non-fast-forward") || has("fetch first") || has("stale info") || has("tip of your current branch is behind"))
    {
        (
            ErrorKind::NonFastForward,
            "The remote contains commits that you do not have locally. Pull or fetch before pushing.".into(),
        )
    } else if has("host key verification failed") || has("remote host identification has changed") {
        (
            ErrorKind::HostKey,
            "The SSH host key for this remote could not be verified. Connect once from a terminal to trust the host.".into(),
        )
    } else if has("authentication failed")
        || has("could not read username")
        || has("could not read password")
        || has("permission denied (publickey")
        || has("terminal prompts disabled")
        || has("invalid username or password")
        || has("http basic: access denied")
        || has("the requested url returned error: 403")
        || has("the requested url returned error: 401")
    {
        (
            ErrorKind::Authentication,
            "Authentication failed. Sign in to your account or check your SSH keys and credential helper.".into(),
        )
    } else if has("repository not found") || (has("does not appear to be a git repository") && has("fatal")) {
        (ErrorKind::RepositoryNotFound, "The remote repository was not found, or you don't have access to it.".into())
    } else if has("could not resolve host")
        || has("connection refused")
        || has("connection timed out")
        || has("network is unreachable")
        || has("failed to connect")
        || has("operation timed out")
    {
        (ErrorKind::Network, "Unable to reach the remote. Check your network connection.".into())
    } else if has("your local changes to the following files would be overwritten")
        || has("untracked working tree files would be overwritten")
        || has("please commit your changes or stash them")
    {
        (ErrorKind::LocalChangesOverwritten, "Your uncommitted changes would be overwritten. Commit or stash them first.".into())
    } else if has("conflict (") || has("automatic merge failed") || has("could not apply") || has("after resolving the conflicts")
    {
        (ErrorKind::Conflict, "The operation resulted in conflicts that need to be resolved.".into())
    } else if has("has no upstream branch") || has("no upstream configured") || has("there is no tracking information") {
        (ErrorKind::NoUpstream, "The current branch has no upstream branch.".into())
    } else if has("nothing to commit") || has("no changes added to commit") {
        (ErrorKind::NothingToCommit, "There is nothing to commit.".into())
    } else {
        let first = stderr
            .lines()
            .map(str::trim)
            .find(|l| l.starts_with("fatal:") || l.starts_with("error:"))
            .or_else(|| stderr.lines().map(str::trim).find(|l| !l.is_empty()))
            .unwrap_or("")
            .trim_start_matches("fatal:")
            .trim_start_matches("error:")
            .trim()
            .to_string();
        let sub = args.iter().find(|a| !a.starts_with('-')).copied().unwrap_or("git");
        let msg = if first.is_empty() { format!("git {sub} failed with exit code {}", out.code) } else { first };
        (ErrorKind::Git, msg)
    };
    let detail = if stderr.is_empty() { stdout_tail.trim().to_string() } else { stderr.to_string() };
    AppError::new(kind, message).with_detail(redact_url(&detail))
}

/// Registry of cancellable long-running operations, keyed by an id chosen by the UI.
#[derive(Default)]
pub struct Operations {
    inner: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl Operations {
    pub fn register(&self, id: &str) -> oneshot::Receiver<()> {
        let (tx, rx) = oneshot::channel();
        self.inner.lock().unwrap().insert(id.to_string(), tx);
        rx
    }

    pub fn finish(&self, id: &str) {
        self.inner.lock().unwrap().remove(id);
    }

    pub fn cancel(&self, id: &str) -> bool {
        match self.inner.lock().unwrap().remove(id) {
            Some(tx) => tx.send(()).is_ok(),
            None => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn out(stderr: &str) -> GitOutput {
        GitOutput { stdout: vec![], stderr: stderr.into(), code: 1 }
    }

    #[test]
    fn classifies_rejected_push() {
        let e = classify_error(
            &["push"],
            &out(" ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'x'"),
        );
        assert_eq!(e.kind, ErrorKind::NonFastForward);
    }

    #[test]
    fn classifies_divergent_pull() {
        let e = classify_error(&["pull"], &out("hint: ...\nfatal: Need to specify how to reconcile divergent branches."));
        assert_eq!(e.kind, ErrorKind::Divergent);
    }

    #[test]
    fn classifies_auth() {
        let e = classify_error(
            &["fetch"],
            &out("fatal: could not read Username for 'https://github.com': terminal prompts disabled"),
        );
        assert_eq!(e.kind, ErrorKind::Authentication);
    }

    #[test]
    fn generic_error_uses_fatal_line() {
        let e = classify_error(&["checkout"], &out("fatal: invalid reference: nope"));
        assert_eq!(e.kind, ErrorKind::Git);
        assert_eq!(e.message, "invalid reference: nope");
    }

    #[test]
    fn redacts_credentials() {
        assert_eq!(redact_url("https://user:tok@github.com/a/b.git"), "https://***@github.com/a/b.git");
        assert_eq!(redact_url("https://github.com/a/b.git"), "https://github.com/a/b.git");
        assert_eq!(redact_url("git@github.com:a/b.git"), "git@github.com:a/b.git");
    }
}
