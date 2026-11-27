# Third-party notices

Gitvora is distributed under the MIT license (see `LICENSE`). It is built on
the following open-source projects. Each is used under its own license; full
license texts are included in their source distributions. Transitive
dependencies can be listed with `npm ls --all` and `cargo tree` and are
predominantly MIT, Apache-2.0, BSD or ISC licensed.

## Runtime (Rust)

| Project | License |
|---|---|
| Tauri 2 and plugins (dialog, opener, window-state, log, single-instance) | MIT OR Apache-2.0 |
| tokio | MIT |
| serde, serde_json | MIT OR Apache-2.0 |
| reqwest (rustls) | MIT OR Apache-2.0 |
| keyring | MIT OR Apache-2.0 |
| trash | MIT |
| which | MIT |
| url | MIT OR Apache-2.0 |
| thiserror, log, base64 | MIT OR Apache-2.0 |

## Runtime (frontend)

| Project | License |
|---|---|
| React, React DOM | MIT |
| Zustand | MIT |
| @tanstack/react-virtual | MIT |
| highlight.js | BSD-3-Clause |
| Lucide icons (lucide-react) | ISC |
| clsx | MIT |
| @tauri-apps/api and plugin bindings | MIT OR Apache-2.0 |

## Bundled in the Snap

| Project | License |
|---|---|
| Git | GPL-2.0 (run as a separate program, not linked) |
| Git LFS | MIT |
| OpenSSH client | BSD-style |
| GNOME platform / WebKitGTK (via the gnome-core26 content snap) | LGPL-2.1+ and others |

## Design reference

The interface follows the familiar layout and colour conventions of the
open-source GitHub Desktop application (MIT). No GitHub Desktop source code,
logos or artwork are included. Gitvora is not affiliated with GitHub, Inc.
