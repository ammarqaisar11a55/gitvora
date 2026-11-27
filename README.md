<p align="center">
  <img src="docs/brand/gitvora-logo.svg" width="112" height="112" alt="Gitvora logo">
</p>

<h1 align="center">Gitvora</h1>

<p align="center"><strong>Git, without the guesswork.</strong><br>A free, open-source desktop Git client for Linux.</p>

<p align="center"><a href="https://ammarqaisar11a55.github.io/gitvora/"><strong>Website</strong></a> &nbsp;&middot;&nbsp; <a href="https://github.com/ammarqaisar11a55/gitvora/releases/latest"><strong>Download</strong></a> &nbsp;&middot;&nbsp; <a href="INSTALLATION.md"><strong>Install guide</strong></a></p>

<p align="center">
  <a href="https://github.com/ammarqaisar11a55/gitvora/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/ammarqaisar11a55/gitvora?color=5641d6"></a>
  <a href="https://github.com/ammarqaisar11a55/gitvora/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ammarqaisar11a55/gitvora/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-1a1d26"></a>
</p>

<p align="center">
  <img src="docs/brand/social-preview.png" width="860" alt="Gitvora: Git, without the guesswork. The app showing a diff with two lines staged.">
</p>

Gitvora is an open-source desktop Git client for Ubuntu and other Linux
distributions. It follows the familiar GitHub Desktop workflow: review your
changes, stage them, write a commit, and sync with your remote, all without
leaving the app. GitHub is the primary integration, and GitLab, Bitbucket and
any other Git server work too.

> Gitvora is an independent project. It is not affiliated with or endorsed by
> GitHub, Inc.

## Screenshots

| Changes | History |
|---|---|
| ![Changes view](docs/screenshots/changes-light.png) | ![History view](docs/screenshots/history-dark.png) |

| Split diff | Branches |
|---|---|
| ![Split diff](docs/screenshots/split-diff-dark.png) | ![Branch list](docs/screenshots/branches-dark.png) |

## Features

- **Changes**: modified, added, deleted, renamed, untracked and conflicted
  files; stage or unstage per file, per hunk or per line (click or drag over the
  line numbers); discard files or selected lines (files go to the trash) with
  confirmation; ignore files; resolve conflicts with ours, theirs, a merge tool
  or by marking them resolved.
- **Diffs**: unified and side-by-side, line numbers, syntax highlighting,
  intra-line highlights, hide whitespace, wrap, jump between changes, image
  previews, and protection for very large or binary files.
- **Commits**: summary and description, amend, undo last commit, Git hooks and
  commit signing from your Git configuration.
- **Branches**: create (from current, default or any commit), switch (stash or
  bring your changes), rename, delete locally or on the remote, merge or squash
  merge, compare branches.
- **Sync**: fetch, pull (choose merge or rebase when diverged), push, publish
  branches, force push with lease after confirmation, progress and cancel.
- **History**: fast paginated history, search, unpushed markers, tags, revert,
  cherry-pick, reset (soft or mixed), check out commits.
- **Edit history**: reorder, reword, squash, fixup and drop commits, and rebase
  the current branch onto another branch, with conflict handling.
- **More Git**: stashes, tags, worktrees, remotes, submodules, Git LFS
  awareness, `.gitignore` editor, per-repository identity.
- **Credentials**: Gitvora is Git's credential helper and askpass program. It
  asks for usernames, passwords, tokens, SSH key passphrases and new SSH host
  keys in a dialog and can save them in your system keyring. You don't need a
  credential helper installed on the system.
- **GitHub and GitHub Enterprise**: sign in through your browser (device flow)
  or with a token, use multiple accounts, browse and clone your repositories,
  publish public or private repositories, list and create pull requests with
  CI status.
- **Desktop**: light, dark and system themes, custom title bar with menus,
  configurable keyboard shortcuts, drag and drop folders, open in editor or
  file manager.

## Installation

Download a package for your distribution from the
[GitHub releases](https://github.com/ammarqaisar11a55/gitvora/releases) page:

| Distribution | Package | Install |
|---|---|---|
| Ubuntu, Debian, Linux Mint, Pop!_OS, Zorin OS | `.deb` | `sudo apt install ./gitvora_<version>_amd64.deb` |
| Fedora, RHEL / Alma / Rocky, openSUSE | `.rpm` | `sudo dnf install ./gitvora-<version>-1.x86_64.rpm` |
| Any distribution | `.AppImage` | `chmod +x Gitvora-*.AppImage && ./Gitvora-*.AppImage` |
| Arch and others | `.tar.gz` | extract and run `./gitvora` |

Packages are built for x86_64 (amd64) and aarch64 (arm64). See
[INSTALLATION.md](INSTALLATION.md) for details. A strictly confined snap is
prepared but not published yet.

## Supported distributions

Ubuntu 22.04 and newer, Debian 12+, Fedora 40+, Linux Mint 21+, Pop!_OS,
Zorin OS, and other distributions that support snaps or WebKitGTK 4.1. It
works on both Wayland and X11 and on any desktop environment.

## Technology

| Layer | Stack |
|---|---|
| UI | React 19, TypeScript, Vite, Tailwind CSS 4, Zustand, Lucide icons |
| Desktop | Tauri 2 (Rust), WebKitGTK |
| Git | The official `git` CLI, run without a shell and parsed into structured data |
| Secrets | System keyring (Secret Service) |
| Packaging | Snapcraft (core26, strict), deb, rpm, AppImage |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development

```bash
npm install
npm run tauri dev
```

Prerequisites, tests and the browser preview harness are covered in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Snap packaging is covered in
[docs/SNAPCRAFT.md](docs/SNAPCRAFT.md).

## Known limitations

- Browser sign-in needs a GitHub OAuth App client id, either set at build
  time or in Settings. Personal access tokens always work.
- Pull and merge requests for GitLab and Bitbucket open in the browser. There
  is no API integration for them yet.
- History editing covers linear history. It refuses ranges that contain merge
  commits.
- In the snap, Git hooks run inside the sandbox, so hooks that need tools
  installed on the host (node, python, linters) fail. Gitvora shows the hook
  output and offers to commit without hooks. If you rely on such hooks, use the
  deb, rpm or AppImage build. See [docs/SNAPCRAFT.md](docs/SNAPCRAFT.md).

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Third-party components are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
