//! `GIT_ASKPASS` trampoline.
//!
//! For HTTPS remotes on a host the user signed in to, git is started with
//! `GIT_ASKPASS` pointing at the Gitvora executable itself. When git asks for
//! a username or password it runs `gitvora "Password for 'https://…': "`; the
//! early check in `main` answers from environment variables set only for that
//! git process and exits before any UI starts. The token is never written to
//! disk, never put on a command line and only answered for the expected host.

use std::ffi::OsString;

pub const FLAG: &str = "GITVORA_ASKPASS";
const HOST: &str = "GITVORA_ASKPASS_HOST";
const USER: &str = "GITVORA_ASKPASS_USER";
const TOKEN: &str = "GITVORA_ASKPASS_TOKEN";

/// Environment for a git process that should authenticate with `token`.
pub fn env_for(host: &str, username: &str, token: &str) -> Vec<(OsString, OsString)> {
    let exe = std::env::current_exe().unwrap_or_else(|_| "gitvora".into());
    vec![
        ("GIT_ASKPASS".into(), exe.into_os_string()),
        (FLAG.into(), "1".into()),
        (HOST.into(), host.to_ascii_lowercase().into()),
        (USER.into(), username.into()),
        (TOKEN.into(), token.into()),
        // Ignore credential helpers for this invocation so a stale stored
        // credential can't shadow the account the user signed in with.
        ("GIT_CONFIG_COUNT".into(), "1".into()),
        ("GIT_CONFIG_KEY_0".into(), "credential.helper".into()),
        ("GIT_CONFIG_VALUE_0".into(), "".into()),
    ]
}

/// Extract the host from a prompt such as `Password for 'https://user@github.com': `.
pub fn prompt_host(prompt: &str) -> Option<String> {
    let start = prompt.find('\'')? + 1;
    let end = start + prompt[start..].find('\'')?;
    let url = &prompt[start..end];
    let after_scheme = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let authority = after_scheme.split('/').next()?;
    let host_port = authority.rsplit('@').next()?;
    let host = host_port.split(':').next()?;
    Some(host.to_ascii_lowercase())
}

/// Answer an askpass prompt. Returns `None` when the prompt is not ours.
pub fn answer(prompt: &str, expected_host: &str, user: &str, token: &str) -> Option<String> {
    if prompt_host(prompt).as_deref() != Some(&expected_host.to_ascii_lowercase()) {
        return None;
    }
    let p = prompt.trim_start().to_ascii_lowercase();
    if p.starts_with("username") {
        Some(user.to_string())
    } else if p.starts_with("password") {
        Some(token.to_string())
    } else {
        None
    }
}

/// Called first thing in `main`. Returns `true` if this process was an askpass invocation.
pub fn handle_if_askpass() -> bool {
    if std::env::var(FLAG).as_deref() != Ok("1") {
        return false;
    }
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 2 {
        return false;
    }
    let host = std::env::var(HOST).unwrap_or_default();
    let user = std::env::var(USER).unwrap_or_default();
    let token = std::env::var(TOKEN).unwrap_or_default();
    match answer(&args[1], &host, &user, &token) {
        Some(reply) => {
            println!("{reply}");
            std::process::exit(0);
        }
        None => std::process::exit(1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_prompt_hosts() {
        assert_eq!(prompt_host("Username for 'https://github.com': ").as_deref(), Some("github.com"));
        assert_eq!(prompt_host("Password for 'https://octo@GitHub.com': ").as_deref(), Some("github.com"));
        assert_eq!(prompt_host("Password for 'https://u@ghe.corp:8443/path': ").as_deref(), Some("ghe.corp"));
        assert_eq!(prompt_host("Enter passphrase"), None);
    }

    #[test]
    fn answers_only_for_expected_host() {
        assert_eq!(answer("Username for 'https://github.com': ", "github.com", "me", "t").as_deref(), Some("me"));
        assert_eq!(answer("Password for 'https://me@github.com': ", "github.com", "me", "t").as_deref(), Some("t"));
        assert_eq!(answer("Password for 'https://evil.com': ", "github.com", "me", "t"), None);
    }
}
