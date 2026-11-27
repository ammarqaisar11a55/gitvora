//! End-to-end tests of the credential trampoline: git runs the real Gitvora
//! binary as credential helper / askpass, which relays to an in-process server.

use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

use gitvora_lib::security::trampoline::{Handler, Request, Trampoline};

fn start(log: Arc<Mutex<Vec<Request>>>) -> Arc<Trampoline> {
    let handler: Handler = Arc::new(move |req, _ctx| {
        let log = log.clone();
        Box::pin(async move {
            log.lock().unwrap().push(req.clone());
            match req {
                Request::Credential { operation, input } if operation == "get" && input.contains("host=known.example") => {
                    Some("username=alice\npassword=s3cret\n".to_string())
                }
                Request::Credential { .. } => Some(String::new()),
                Request::Askpass { prompt } if prompt.starts_with("Username") => Some("bob".into()),
                Request::Askpass { prompt } if prompt.starts_with("Password") => Some("hunter2".into()),
                Request::Askpass { .. } => None,
            }
        })
    });
    Trampoline::start_with_exe(handler, env!("CARGO_BIN_EXE_gitvora").into()).expect("start trampoline")
}

fn credential_fill(env: &[(std::ffi::OsString, std::ffi::OsString)], host: &str) -> String {
    let mut child = Command::new("git")
        .args(["credential", "fill"])
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .envs(env.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("git");
    child.stdin.take().unwrap().write_all(format!("protocol=https\nhost={host}\n\n").as_bytes()).unwrap();
    String::from_utf8_lossy(&child.wait_with_output().unwrap().stdout).into_owned()
}

#[test]
fn credential_helper_and_askpass_relay_to_the_app() {
    let log = Arc::new(Mutex::new(Vec::new()));
    let t = start(log.clone());
    let (env, guard) = t.env("test", false);

    // Known host: answered by the credential helper role.
    let out = credential_fill(&env, "known.example");
    assert!(out.contains("username=alice") && out.contains("password=s3cret"), "{out}");

    // Unknown host: helper returns nothing, git falls back to askpass prompts.
    let out = credential_fill(&env, "other.example");
    assert!(out.contains("username=bob") && out.contains("password=hunter2"), "{out}");
    assert!(log.lock().unwrap().iter().any(|r| matches!(r, Request::Askpass { prompt } if prompt.contains("other.example"))));

    // Once the operation's token is dropped, requests are refused.
    drop(guard);
    let out = credential_fill(&env, "known.example");
    assert!(!out.contains("s3cret"), "{out}");
}
