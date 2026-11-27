//! Credential "trampoline", modelled on GitHub Desktop.
//!
//! Gitvora registers its own executable as git's `GIT_ASKPASS`, ssh's
//! `SSH_ASKPASS` and as a git credential helper. When git or ssh need
//! something (a username, password, key passphrase, host-key confirmation),
//! they start `gitvora <prompt>` / `gitvora credential <op>`. That short-lived
//! process connects to a Unix socket served by the running app, proves it
//! belongs to a live operation with a per-operation token, and relays the
//! request. The app answers from signed-in accounts and the system keyring, or
//! asks the user in a dialog.
//!
//! Because the app itself is the credential helper, no helper needs to be
//! installed on the host — which also makes credentials work inside the snap
//! sandbox.

use std::collections::HashSet;
use std::ffi::OsString;
use std::future::Future;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
use tokio::net::UnixListener;

pub const ENV_SOCKET: &str = "GITVORA_TRAMPOLINE";
pub const ENV_TOKEN: &str = "GITVORA_TRAMPOLINE_TOKEN";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Request {
    /// GIT_ASKPASS / SSH_ASKPASS with the prompt text.
    Askpass { prompt: String },
    /// `git credential-<helper> get|store|erase` with its stdin.
    Credential { operation: String, input: String },
}

#[derive(Debug, Serialize, Deserialize)]
struct Envelope {
    token: String,
    request: Request,
}

#[derive(Debug, Serialize, Deserialize)]
struct Reply {
    ok: bool,
    output: String,
}

/// Context of the git operation a token was issued for.
#[derive(Debug, Clone, Default)]
pub struct OperationContext {
    /// Unique id of the operation (used to detect repeated prompts).
    pub id: String,
    /// Human-readable description, shown in prompts ("Pushing to origin").
    pub title: String,
}

pub type Handler = Arc<dyn Fn(Request, OperationContext) -> Pin<Box<dyn Future<Output = Option<String>> + Send>> + Send + Sync>;

pub struct Trampoline {
    socket: PathBuf,
    exe: PathBuf,
    tokens: Mutex<std::collections::HashMap<String, OperationContext>>,
}

/// Keeps a token valid for the lifetime of one git operation.
pub struct TokenGuard {
    trampoline: Arc<Trampoline>,
    token: String,
}

impl Drop for TokenGuard {
    fn drop(&mut self) {
        self.trampoline.tokens.lock().unwrap().remove(&self.token);
    }
}

fn random_hex(n: usize) -> String {
    let mut buf = vec![0u8; n];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        let _ = f.read_exact(&mut buf);
    }
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

impl Trampoline {
    /// Start listening. The socket lives in `$XDG_RUNTIME_DIR` (private to the
    /// user, and to the snap when confined) with 0600 permissions.
    pub fn start(handler: Handler) -> std::io::Result<Arc<Self>> {
        Self::start_with_exe(handler, std::env::current_exe().unwrap_or_else(|_| "gitvora".into()))
    }

    /// Like [`start`], with an explicit path to the Gitvora executable that git
    /// should run as askpass / credential helper (used by tests).
    pub fn start_with_exe(handler: Handler, exe: PathBuf) -> std::io::Result<Arc<Self>> {
        let dir =
            std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or_else(std::env::temp_dir);
        let socket = dir.join(format!("gitvora-{}-{}.sock", std::process::id(), random_hex(4)));
        let _ = std::fs::remove_file(&socket);
        // Bind with std (setup may run outside a Tokio context) and hand the
        // listener to the async runtime below.
        let std_listener = std::os::unix::net::UnixListener::bind(&socket)?;
        std_listener.set_nonblocking(true)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&socket, std::fs::Permissions::from_mode(0o600))?;
        }
        let me = Arc::new(Self { socket, exe, tokens: Mutex::new(Default::default()) });
        let server = me.clone();
        tauri::async_runtime::spawn(async move {
            let listener = match UnixListener::from_std(std_listener) {
                Ok(l) => l,
                Err(e) => {
                    log::error!("trampoline: {e}");
                    return;
                }
            };
            loop {
                let Ok((stream, _)) = listener.accept().await else { continue };
                let server = server.clone();
                let handler = handler.clone();
                tauri::async_runtime::spawn(async move {
                    let (read, mut write) = stream.into_split();
                    let mut lines = tokio::io::BufReader::new(read).lines();
                    let Ok(Some(line)) = lines.next_line().await else { return };
                    let reply = match serde_json::from_str::<Envelope>(&line) {
                        Ok(env) => {
                            let ctx = server.tokens.lock().unwrap().get(&env.token).cloned();
                            match ctx {
                                Some(ctx) => match handler(env.request, ctx).await {
                                    Some(output) => Reply { ok: true, output },
                                    None => Reply { ok: false, output: String::new() },
                                },
                                None => {
                                    log::warn!("trampoline: rejected request with unknown token");
                                    Reply { ok: false, output: String::new() }
                                }
                            }
                        }
                        Err(_) => Reply { ok: false, output: String::new() },
                    };
                    let mut out = serde_json::to_string(&reply).unwrap_or_default();
                    out.push('\n');
                    let _ = write.write_all(out.as_bytes()).await;
                });
            }
        });
        Ok(me)
    }

    pub fn socket(&self) -> &Path {
        &self.socket
    }

    /// Environment for one git operation. `reset_helpers` disables the user's
    /// own credential helpers (used for hosts with a signed-in account so a
    /// stale stored credential can't shadow the account).
    pub fn env(self: &Arc<Self>, title: &str, reset_helpers: bool) -> (Vec<(OsString, OsString)>, TokenGuard) {
        let token = random_hex(24);
        self.tokens.lock().unwrap().insert(token.clone(), OperationContext { id: random_hex(6), title: title.to_string() });
        let exe = self.exe.clone();
        let exe_s = exe.to_string_lossy().to_string();
        let helper = format!("!'{}' credential", exe_s.replace('\'', r"'\''"));
        let mut env: Vec<(OsString, OsString)> = vec![
            ("GIT_ASKPASS".into(), exe.clone().into_os_string()),
            ("SSH_ASKPASS".into(), exe.into_os_string()),
            ("SSH_ASKPASS_REQUIRE".into(), "force".into()),
            (ENV_SOCKET.into(), self.socket.clone().into_os_string()),
            (ENV_TOKEN.into(), token.clone().into()),
        ];
        let mut entries: Vec<(&str, &str)> = Vec::new();
        if reset_helpers {
            entries.push(("credential.helper", ""));
        }
        entries.push(("credential.helper", &helper));
        env.push(("GIT_CONFIG_COUNT".into(), entries.len().to_string().into()));
        for (i, (k, v)) in entries.iter().enumerate() {
            env.push((format!("GIT_CONFIG_KEY_{i}").into(), (*k).into()));
            env.push((format!("GIT_CONFIG_VALUE_{i}").into(), (*v).into()));
        }
        (env, TokenGuard { trampoline: self.clone(), token })
    }
}

impl Drop for Trampoline {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.socket);
    }
}

// ------------------------------------------------------------------ client side

fn send(request: Request) -> Option<String> {
    let socket = std::env::var_os(ENV_SOCKET)?;
    let token = std::env::var(ENV_TOKEN).ok()?;
    let mut stream = std::os::unix::net::UnixStream::connect(socket).ok()?;
    let mut msg = serde_json::to_string(&Envelope { token, request }).ok()?;
    msg.push('\n');
    stream.write_all(msg.as_bytes()).ok()?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).ok()?;
    let reply: Reply = serde_json::from_str(&line).ok()?;
    reply.ok.then_some(reply.output)
}

/// Called first thing in `main`. Returns `true` if this process was started
/// by git / ssh as a trampoline client (it then exits with the answer).
pub fn handle_if_trampoline() -> bool {
    if std::env::var_os(ENV_SOCKET).is_none() {
        return false;
    }
    let args: Vec<String> = std::env::args().collect();
    if args.len() >= 3 && args[1] == "credential" {
        let mut input = String::new();
        let _ = std::io::stdin().read_to_string(&mut input);
        let op = args[2].clone();
        match send(Request::Credential { operation: op, input }) {
            Some(out) => {
                print!("{out}");
                std::process::exit(0);
            }
            // Helpers must not fail loudly: an empty answer lets git continue.
            None => std::process::exit(0),
        }
    }
    if args.len() == 2 {
        match send(Request::Askpass { prompt: args[1].clone() }) {
            Some(out) => {
                println!("{out}");
                std::process::exit(0);
            }
            None => std::process::exit(1),
        }
    }
    false
}

// ------------------------------------------------------------------ parsing helpers

/// Parse git credential helper input (`key=value` lines).
pub fn parse_credential_input(input: &str) -> std::collections::HashMap<String, String> {
    input.lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k.trim().to_string(), v.to_string())).collect()
}

#[derive(Debug, Clone, PartialEq)]
pub enum PromptKind {
    /// `Username for 'https://host': `
    Username {
        host: String,
    },
    /// `Password for 'https://user@host': `
    Password {
        host: String,
        username: Option<String>,
    },
    /// `Enter passphrase for key '/home/u/.ssh/id_ed25519': `
    SshPassphrase {
        key: String,
    },
    /// ssh host authenticity confirmation.
    SshHostKey {
        text: String,
    },
    /// `user@host's password: `
    SshPassword {
        target: String,
    },
    Other {
        text: String,
    },
}

pub fn classify_prompt(prompt: &str) -> PromptKind {
    let p = prompt.trim();
    let quoted = || {
        let start = p.find('\'')? + 1;
        let end = start + p[start..].find('\'')?;
        Some(p[start..end].to_string())
    };
    if p.starts_with("Username for ") {
        if let Some(url) = quoted() {
            return PromptKind::Username { host: url_host(&url).0 };
        }
    }
    if p.starts_with("Password for ") {
        if let Some(url) = quoted() {
            let (host, user) = url_host(&url);
            return PromptKind::Password { host, username: user };
        }
    }
    if p.starts_with("Enter passphrase for key ") {
        if let Some(key) = quoted() {
            return PromptKind::SshPassphrase { key };
        }
    }
    if p.contains("Are you sure you want to continue connecting") {
        return PromptKind::SshHostKey { text: p.to_string() };
    }
    if let Some(target) = p.strip_suffix("'s password:") {
        return PromptKind::SshPassword { target: target.to_string() };
    }
    PromptKind::Other { text: p.to_string() }
}

/// Host (lowercase, without port) and username from `https://user@host:port/…`.
pub fn url_host(url: &str) -> (String, Option<String>) {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let authority = rest.split('/').next().unwrap_or("");
    let (user, hostport) = match authority.rsplit_once('@') {
        Some((u, h)) => (Some(u.to_string()), h),
        None => (None, authority),
    };
    let host = hostport.split(':').next().unwrap_or("").to_ascii_lowercase();
    (host, user.filter(|u| !u.is_empty()))
}

/// Tracks prompts per operation so a repeated prompt (wrong password /
/// passphrase) isn't answered with the same stored value forever.
#[derive(Default)]
pub struct PromptMemory {
    seen: Mutex<HashSet<String>>,
}

impl PromptMemory {
    /// Returns true the first time `key` is seen.
    pub fn first(&self, key: &str) -> bool {
        self.seen.lock().unwrap().insert(key.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_prompts() {
        assert_eq!(classify_prompt("Username for 'https://gitlab.com': "), PromptKind::Username { host: "gitlab.com".into() });
        assert_eq!(
            classify_prompt("Password for 'https://me@Git.Example.org:8443': "),
            PromptKind::Password { host: "git.example.org".into(), username: Some("me".into()) }
        );
        assert_eq!(
            classify_prompt("Enter passphrase for key '/home/u/.ssh/id_ed25519': "),
            PromptKind::SshPassphrase { key: "/home/u/.ssh/id_ed25519".into() }
        );
        assert!(matches!(
            classify_prompt("The authenticity of host 'x' can't be established.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? "),
            PromptKind::SshHostKey { .. }
        ));
        assert_eq!(
            classify_prompt("git@host.example's password: "),
            PromptKind::SshPassword { target: "git@host.example".into() }
        );
    }

    #[test]
    fn parses_credential_input() {
        let m = parse_credential_input("protocol=https\nhost=gitlab.com\nusername=me\n\n");
        assert_eq!(m.get("host").map(String::as_str), Some("gitlab.com"));
        assert_eq!(m.get("username").map(String::as_str), Some("me"));
    }
}
