//! End-to-end test of the GIT_ASKPASS trampoline: git asks the real Gitvora
//! binary for credentials, which answers only for the expected host.

use std::io::Write;
use std::process::{Command, Stdio};

fn credential_fill(host: &str, expected_host: &str) -> String {
    let exe = env!("CARGO_BIN_EXE_gitvora");
    let mut child = Command::new("git")
        .args(["-c", "credential.helper=", "credential", "fill"])
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", exe)
        .env("GITVORA_ASKPASS", "1")
        .env("GITVORA_ASKPASS_HOST", expected_host)
        .env("GITVORA_ASKPASS_USER", "octocat")
        .env("GITVORA_ASKPASS_TOKEN", "gho_testtoken")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("git");
    child.stdin.take().unwrap().write_all(format!("protocol=https\nhost={host}\n\n").as_bytes()).unwrap();
    let out = child.wait_with_output().unwrap();
    String::from_utf8_lossy(&out.stdout).into_owned()
}

#[test]
fn askpass_supplies_credentials_for_matching_host() {
    let out = credential_fill("github.com", "github.com");
    assert!(out.contains("username=octocat"), "{out}");
    assert!(out.contains("password=gho_testtoken"), "{out}");
}

#[test]
fn askpass_refuses_other_hosts() {
    let out = credential_fill("evil.example.com", "github.com");
    assert!(!out.contains("gho_testtoken"), "{out}");
}
