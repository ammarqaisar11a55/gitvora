//! Integration with the desktop: file manager, external editors, browser.

pub mod portal;

use std::path::Path;
use std::process::Stdio;

use serde::Serialize;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorInfo {
    pub id: String,
    pub name: String,
    pub command: String,
}

/// Known editors: (id, display name, candidate executables).
const EDITORS: &[(&str, &str, &[&str])] = &[
    ("vscode", "Visual Studio Code", &["code"]),
    ("vscodium", "VSCodium", &["codium", "vscodium"]),
    ("vscode-insiders", "VS Code Insiders", &["code-insiders"]),
    ("cursor", "Cursor", &["cursor"]),
    ("zed", "Zed", &["zed", "zeditor", "zedit"]),
    ("sublime", "Sublime Text", &["subl", "sublime_text"]),
    ("intellij", "IntelliJ IDEA", &["idea", "intellij-idea-ultimate", "intellij-idea-community", "idea.sh"]),
    ("pycharm", "PyCharm", &["pycharm", "pycharm-professional", "pycharm-community", "charm"]),
    ("webstorm", "WebStorm", &["webstorm"]),
    ("clion", "CLion", &["clion"]),
    ("goland", "GoLand", &["goland"]),
    ("rustrover", "RustRover", &["rustrover"]),
    ("android-studio", "Android Studio", &["android-studio", "studio.sh"]),
    ("fleet", "Fleet", &["fleet"]),
    ("lapce", "Lapce", &["lapce"]),
    ("kate", "Kate", &["kate"]),
    ("gnome-text-editor", "GNOME Text Editor", &["gnome-text-editor"]),
    ("gedit", "gedit", &["gedit"]),
    ("geany", "Geany", &["geany"]),
    ("mousepad", "Mousepad", &["mousepad"]),
    ("xed", "Xed", &["xed"]),
    ("pluma", "Pluma", &["pluma"]),
    ("kwrite", "KWrite", &["kwrite"]),
    ("emacs", "Emacs", &["emacs"]),
    ("gvim", "GVim", &["gvim"]),
    ("neovide", "Neovide", &["neovide"]),
];

pub fn detect_editors() -> Vec<EditorInfo> {
    let mut found = Vec::new();
    for (id, name, cmds) in EDITORS {
        if let Some(path) = cmds.iter().find_map(|c| which::which(c).ok()) {
            found.push(EditorInfo { id: id.to_string(), name: name.to_string(), command: path.to_string_lossy().into() });
        }
    }
    found
}

/// Split a command line into argv, honouring single/double quotes and backslash escapes.
pub fn split_command(cmd: &str) -> AppResult<Vec<String>> {
    let mut args = Vec::new();
    let mut cur = String::new();
    let mut in_arg = false;
    let mut quote: Option<char> = None;
    let mut chars = cmd.chars();
    while let Some(c) = chars.next() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some('"'), '\\') => {
                if let Some(n) = chars.next() {
                    cur.push(n);
                }
            }
            (Some(_), c) => cur.push(c),
            (None, '\'' | '"') => {
                quote = Some(c);
                in_arg = true;
            }
            (None, '\\') => {
                if let Some(n) = chars.next() {
                    cur.push(n);
                    in_arg = true;
                }
            }
            (None, c) if c.is_whitespace() => {
                if in_arg {
                    args.push(std::mem::take(&mut cur));
                    in_arg = false;
                }
            }
            (None, c) => {
                cur.push(c);
                in_arg = true;
            }
        }
    }
    if quote.is_some() {
        return Err(AppError::invalid("Unterminated quote in editor command."));
    }
    if in_arg {
        args.push(cur);
    }
    Ok(args)
}

fn spawn_detached(program: &str, args: &[String]) -> AppResult<()> {
    let mut cmd = std::process::Command::new(program);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    // Don't leak our askpass variables or snap-specific GTK paths into launched apps.
    cmd.env_remove(crate::security::trampoline::ENV_SOCKET);
    cmd.env_remove(crate::security::trampoline::ENV_TOKEN);
    let mut child = cmd.spawn().map_err(|e| AppError::io(format!("Could not start “{program}”: {e}")))?;
    // Reap the child in the background so it doesn't become a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Open `target` (a file or folder) in the configured editor.
pub fn open_in_editor(editor: &str, custom: &str, target: &Path) -> AppResult<()> {
    let target_s = target.to_string_lossy().to_string();
    match editor {
        "" | "system" => open_path(target),
        // System "Open with" chooser through the desktop portal; reaches
        // host-installed editors even from the snap sandbox.
        "choose" => portal::open_file(target, true),
        "custom" => {
            let mut argv = split_command(custom)?;
            if argv.is_empty() {
                return Err(AppError::invalid("Set a custom editor command in Settings › Integrations."));
            }
            let program = argv.remove(0);
            let mut replaced = false;
            for a in argv.iter_mut() {
                if a.contains("%p") {
                    *a = a.replace("%p", &target_s);
                    replaced = true;
                }
            }
            if !replaced {
                argv.push(target_s);
            }
            spawn_detached(&program, &argv)
        }
        id => {
            let info = detect_editors().into_iter().find(|e| e.id == id).ok_or_else(|| {
                AppError::not_found("The selected editor is not installed. Choose another one in Settings › Integrations.")
            })?;
            spawn_detached(&info.command, &[target_s])
        }
    }
}

/// Open a file or folder with the desktop's default application (portal-aware via xdg-open).
pub fn open_path(path: &Path) -> AppResult<()> {
    if !path.exists() {
        return Err(AppError::not_found(format!("{} does not exist.", path.display())));
    }
    tauri_plugin_opener::open_path(path, None::<&str>)
        .map_err(|e| AppError::io(format!("Could not open {}: {e}", path.display())))
}

/// Reveal a file in the file manager, falling back to opening its folder.
pub fn reveal(path: &Path) -> AppResult<()> {
    if portal::in_snap() && portal::open_directory(path).is_ok() {
        return Ok(());
    }
    if tauri_plugin_opener::reveal_item_in_dir(path).is_ok() {
        return Ok(());
    }
    let dir = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
    open_path(dir)
}

/// Open an http(s) URL in the default browser.
pub fn open_url(url: &str) -> AppResult<()> {
    let parsed = url::Url::parse(url).map_err(|_| AppError::invalid("Invalid URL"))?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(AppError::invalid("Only web links can be opened."));
    }
    tauri_plugin_opener::open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| AppError::io(format!("Could not open the browser: {e}")))
}

/// Total size in bytes of a directory tree (best effort).
pub fn dir_size(path: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![path.to_path_buf()];
    while let Some(p) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&p) {
            for e in entries.flatten() {
                match e.metadata() {
                    Ok(m) if m.is_dir() => stack.push(e.path()),
                    Ok(m) => total += m.len(),
                    Err(_) => {}
                }
            }
        }
    }
    total
}

/// Find git repositories (folders containing `.git`) under `root`, up to `depth` levels.
pub fn scan_for_repositories(root: &Path, depth: usize, limit: usize) -> Vec<String> {
    let mut found = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, d)) = stack.pop() {
        if found.len() >= limit {
            break;
        }
        if dir.join(".git").exists() {
            found.push(dir.to_string_lossy().to_string());
            continue;
        }
        if d >= depth {
            continue;
        }
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for e in entries.flatten() {
                let name = e.file_name();
                let name = name.to_string_lossy();
                if name.starts_with('.') || name == "node_modules" || name == "target" {
                    continue;
                }
                if e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                    stack.push((e.path(), d + 1));
                }
            }
        }
    }
    found.sort();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_commands() {
        assert_eq!(split_command("code -n").unwrap(), vec!["code", "-n"]);
        assert_eq!(split_command(r#""/opt/My Editor/bin" --wait '%p'"#).unwrap(), vec!["/opt/My Editor/bin", "--wait", "%p"]);
        assert_eq!(split_command(r"my\ editor x").unwrap(), vec!["my editor", "x"]);
        assert!(split_command("\"open").is_err());
        assert!(split_command("   ").unwrap().is_empty());
    }

    #[test]
    fn scans_repositories() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("a/.git")).unwrap();
        std::fs::create_dir_all(dir.path().join("b/c/.git")).unwrap();
        std::fs::create_dir_all(dir.path().join("node_modules/x/.git")).unwrap();
        let found = scan_for_repositories(dir.path(), 3, 10);
        assert_eq!(found.len(), 2);
    }
}
