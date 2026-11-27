//! XDG desktop portal calls (org.freedesktop.portal.*) over the session bus.
//!
//! Portals let a sandboxed app ask the desktop to act on its behalf. Gitvora
//! uses them so the strictly confined snap behaves like a native app:
//!  - `Trash.TrashFile` moves discarded files to the user's real trash;
//!  - `OpenURI.OpenFile` with `ask` shows the system "Open with" chooser, so
//!    host-installed editors can be used;
//!  - `OpenURI.OpenDirectory` reveals a file in the file manager.
//!
//! They work outside the snap too, wherever xdg-desktop-portal runs.

use std::collections::HashMap;
use std::os::fd::{FromRawFd, IntoRawFd};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::time::Duration;

use dbus::arg::{RefArg, Variant};
use dbus::blocking::Connection;

use crate::error::{AppError, AppResult};

const DEST: &str = "org.freedesktop.portal.Desktop";
const PATH: &str = "/org/freedesktop/portal/desktop";
const TIMEOUT: Duration = Duration::from_secs(10);

fn connection() -> AppResult<Connection> {
    Connection::new_session().map_err(|e| AppError::io(format!("Could not connect to the session bus: {e}")))
}

fn open_fd(path: &Path, o_path: bool) -> AppResult<dbus::arg::OwnedFd> {
    let mut opts = std::fs::OpenOptions::new();
    opts.read(!o_path);
    // O_PATH lets us reference directories and unreadable files; never follow links.
    let flags = libc::O_CLOEXEC | libc::O_NOFOLLOW | if o_path { libc::O_PATH } else { 0 };
    opts.custom_flags(flags);
    let file = opts.open(path).map_err(|e| AppError::io(format!("Could not open {}: {e}", path.display())))?;
    // SAFETY: we own the descriptor obtained from `into_raw_fd`.
    Ok(unsafe { dbus::arg::OwnedFd::from_raw_fd(file.into_raw_fd()) })
}

fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    // Portal calls are quick; run them on a plain thread to stay off async workers.
    std::thread::spawn(f).join().map_err(|_| AppError::internal("portal thread panicked"))?
}

/// Move a file or symlink to the user's trash. Returns `Ok(false)` if the
/// portal is unavailable or declined, so callers can fall back.
pub fn trash(path: &Path) -> AppResult<bool> {
    let path = path.to_path_buf();
    blocking(move || {
        let conn = match connection() {
            Ok(c) => c,
            Err(_) => return Ok(false),
        };
        let fd = open_fd(&path, true)?;
        let proxy = conn.with_proxy(DEST, PATH, TIMEOUT);
        let res: Result<(u32,), _> = proxy.method_call("org.freedesktop.portal.Trash", "TrashFile", (fd,));
        Ok(matches!(res, Ok((1,))))
    })
}

/// Open a file with the desktop. With `ask`, the user picks the application.
pub fn open_file(path: &Path, ask: bool) -> AppResult<()> {
    let path = path.to_path_buf();
    blocking(move || {
        let conn = connection()?;
        let fd = open_fd(&path, false)?;
        let mut options: HashMap<&str, Variant<Box<dyn RefArg>>> = HashMap::new();
        options.insert("ask", Variant(Box::new(ask)));
        options.insert("writable", Variant(Box::new(true)));
        let proxy = conn.with_proxy(DEST, PATH, TIMEOUT);
        let res: Result<(dbus::Path,), _> = proxy.method_call("org.freedesktop.portal.OpenURI", "OpenFile", ("", fd, options));
        res.map(|_| ()).map_err(|e| AppError::io(format!("The desktop could not open {}: {e}", path.display())))
    })
}

/// Show the folder containing `path` in the file manager (selecting it when supported).
pub fn open_directory(path: &Path) -> AppResult<()> {
    let path = path.to_path_buf();
    blocking(move || {
        let conn = connection()?;
        let fd = open_fd(&path, true)?;
        let options: HashMap<&str, Variant<Box<dyn RefArg>>> = HashMap::new();
        let proxy = conn.with_proxy(DEST, PATH, TIMEOUT);
        let res: Result<(dbus::Path,), _> =
            proxy.method_call("org.freedesktop.portal.OpenURI", "OpenDirectory", ("", fd, options));
        res.map(|_| ()).map_err(|e| AppError::io(format!("The desktop could not show {}: {e}", path.display())))
    })
}

/// True when running inside a snap (portals are then the only way out).
pub fn in_snap() -> bool {
    std::env::var_os("SNAP").is_some()
}
