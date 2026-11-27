# Development

## Prerequisites (Ubuntu / Debian)

```bash
sudo apt install build-essential curl file git pkg-config \
  libwebkit2gtk-4.1-dev librsvg2-dev libdbus-1-dev
```

Fedora: `sudo dnf install webkit2gtk4.1-devel librsvg2-devel dbus-devel openssl-devel gcc-c++`.

Install Node.js 22+ and Rust (stable, via rustup).

## Running

```bash
npm install
npm run tauri dev
```

`npm run dev` alone starts the Vite server. Opening it in a normal browser
loads a **development-only preview harness** (`src/dev/previewBackend.ts`)
with sample data so you can work on layout and styling without the Rust
backend. Append `?theme=dark`, `?diff=split`, `?empty` or `?onboarding` to the
URL. The harness is never part of production builds.

## Tests and checks

```bash
npm run typecheck          # TypeScript
npm test                   # Vitest unit tests (utils, diff model)
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test                 # parser unit tests + git integration tests
```

The integration tests in `src-tauri/tests/` create temporary repositories and
a local bare repository as the remote, so they need `git` but no network.
They isolate themselves from your `~/.gitconfig`.

## Building

```bash
npm run tauri build                     # release binary + deb/rpm/AppImage
npm run tauri build -- --no-bundle      # binary only
```

To enable browser (device flow) sign-in in a build, set the public client id
of a GitHub OAuth App with device flow enabled:

```bash
GITVORA_GITHUB_CLIENT_ID=Iv1.xxxxxxxx npm run tauri build
```

Without it, users can sign in with a personal access token or enter a client
id in Settings › Accounts.

## Project layout

```
src/                     React frontend
  components/            UI components by area (changes, history, diff, …)
  pages/                 Welcome, Repository, Settings
  services/              typed IPC wrappers (git, github, filesystem)
  store/                 Zustand stores, actions, command registry
  utils/ hooks/ styles/ types/
src-tauri/
  src/commands/          Tauri command handlers
  src/git/               git CLI engine
  src/github/            GitHub API + OAuth
  src/providers/         hosting provider detection
  src/security/          keyring + credential trampoline
  src/settings/          persisted state
  src/filesystem/        desktop integration
  tests/                 integration tests
snap/                    Snapcraft packaging
.github/workflows/       CI, snap and release pipelines
```

## Releasing

Release packages are built on GitHub Actions (`.github/workflows/release.yml`),
never locally:

1. Update the version in `package.json` and add a section to `CHANGELOG.md`.
2. Commit, then tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
3. The workflow builds `.deb`, `.rpm`, AppImage and `.tar.gz` for amd64 and
   arm64, installs them on Ubuntu 22.04 and 24.04, Debian 12 and Fedora 42,
   and creates a **draft** GitHub release with checksums and the changelog
   section.
4. Review the draft and publish it.

Every push to `main` runs the same build and install checks and keeps the
packages as workflow artifacts. The snap workflow (`snap.yml`) runs only when
started manually.

## Commit conventions

Use short, imperative [Conventional Commit](https://www.conventionalcommits.org)
subjects (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`). Keep
commits focused and make sure tests pass before committing.
