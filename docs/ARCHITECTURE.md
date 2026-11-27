# Architecture

Gitvora is a Tauri 2 application: a Rust backend that owns every privileged
operation, and a React + TypeScript frontend rendered in the system WebKitGTK
webview.

```
┌──────────────────────── WebKitGTK webview ────────────────────────┐
│ React UI  ─ pages / components                                     │
│   │  Zustand stores (app, repo, ui) + actions (store/actions.ts)    │
│   │  services/*  ── typed wrappers around invoke()                  │
└───┼────────────────────────────────────────────────────────────────┘
    │ Tauri IPC (JSON)                      ▲ events: git-progress
┌───▼──────────────────────── Rust (src-tauri) ──────────────────────┐
│ commands/*   validate input, call services, map errors              │
│ git/*        git CLI engine: runner, parsers, operations            │
│ github/*     REST client + OAuth device flow                        │
│ providers/   remote URL → GitHub / GitLab / Bitbucket / generic     │
│ security/*   keyring token storage, GIT_ASKPASS trampoline          │
│ settings/    persisted non-secret state (state.json)                │
│ filesystem/  editors, file manager, browser, repository scanning    │
└────────────────────────────────────────────────────────────────────┘
                │ std::process (no shell)
                ▼
             git, ssh, git-lfs
```

## Backend

### Git engine (`src-tauri/src/git`)

- **`runner.rs`** — the only place git is spawned. Arguments are passed as an
  argv vector (never through a shell), stdin is closed unless input is
  supplied, `GIT_TERMINAL_PROMPT=0` prevents hangs, and messages are forced to
  English so errors can be classified. Long operations stream stderr to a
  callback for progress and can be cancelled through the `Operations`
  registry. `classify_error` turns git output into an `ErrorKind`
  (`nonFastForward`, `divergent`, `authentication`, `conflict`, …) that the UI
  reacts to.
- **Parsers** — `status.rs` (porcelain v2, `-z`), `diff.rs` (unified diff,
  count-driven hunk parsing, C-quoted paths, binary detection, size limits),
  `log.rs` (record/field separated `git log`), `branch.rs`
  (`for-each-ref`), `stash.rs`, `tag.rs`, `worktree.rs`, `config.rs`.
- **Operations** — `ops.rs` (stage, discard to trash, commit through stdin,
  undo, merge, sequencer, revert, cherry-pick, reset, conflict resolution),
  `remote.rs` (fetch / pull / push), `repo.rs` (discover, init, create,
  clone, operation state, submodules, LFS).
- **`validate.rs`** — every user-supplied ref, revision, path and URL is
  validated before reaching git (no leading `-`, no `..` path escapes, no
  `ext::` URLs, git ref-format rules).

### Credentials: the trampoline

Following GitHub Desktop's design, Gitvora is Git's `GIT_ASKPASS`, ssh's
`SSH_ASKPASS` and a Git credential helper (`credential.helper=!gitvora
credential`). When git or ssh need input, they start a short-lived Gitvora
process. `main()` detects this, connects to a Unix socket served by the running
app in `$XDG_RUNTIME_DIR` (mode 0600), and relays the request with a
per-operation token. Tokens are valid only while that git operation runs.

The app (`commands/trampoline.rs`) answers:

- credential `get`: the signed-in account's token for GitHub hosts, otherwise a
  credential saved in the keyring, otherwise nothing (git then asks via askpass);
- askpass prompts: asks the user in a dialog (username/password or token, SSH
  passphrase, SSH host-key confirmation). The user can choose to save the
  answer;
- credential `store` / `erase`: saves credentials that worked when the user
  asked to remember them, and deletes rejected ones.

Secrets live in the Secret Service through the `keyring` crate. They never
reach the webview, are never written to disk and never appear on a command
line. For hosts with a signed-in account, the user's other credential helpers
are disabled for that invocation so a stale stored credential can't shadow
the account.

### Partial staging and history editing

- `git/patch.rs` ports GitHub Desktop's patch formatter. From the diff on
  screen and the selected lines, it builds a patch that keeps selected changes,
  turns unselected deletions into context and drops unselected additions. The
  patch is applied with `git apply --cached --unidiff-zero` (stage), or as a
  reversed patch to the index (unstage) or working tree (discard). The diff is
  re-read first and the hunk headers compared, so a stale selection is refused.
- `git/rebase.rs` writes the interactive rebase todo itself and sets
  `GIT_SEQUENCE_EDITOR` to copy it into place. Reworded and squashed messages
  are applied by `exec git commit --amend -F` steps. Ranges with merge commits
  and dirty working trees are refused.

### Desktop portals

`filesystem/portal.rs` calls `org.freedesktop.portal.Trash` (discarded files
go to the real trash) and `org.freedesktop.portal.OpenURI` (the "Open with"
chooser and revealing files). This keeps the snap's behaviour the same as a
native install.

### Hosting providers

`providers/` parses remote URLs (HTTPS, SSH, scp-style) into a
`HostedRepository` with kind, owner, name and web URL. API integration is
currently implemented for GitHub / GitHub Enterprise (`github/`); other
providers get browser links for repositories, commits and merge requests.
New providers add a parser rule and, optionally, an API module.

### State

`settings/` persists repositories, preferences and account metadata (no
secrets) to `state.json` in the app config directory, written atomically.
Window geometry is handled by `tauri-plugin-window-state`. Logs go to the app
log directory via `tauri-plugin-log`.

## Frontend

- `store/app.ts` — bootstrap data, preferences, repository list, accounts.
- `store/repo.ts` — the open repository: status, branches, info, history,
  selections, drafts. Loads are guarded against repository switches.
- `store/actions.ts` — user operations with busy state, progress, refresh and
  recovery prompts (rejected push → pull / force push; divergence → merge or
  rebase; uncommitted changes when switching → stash or bring).
- `store/commands.ts` — command registry shared by the application menu and
  keyboard shortcuts.
- `components/diff` — virtualized unified and split diff rendering
  (`@tanstack/react-virtual`), syntax highlighting with highlight.js, and
  intra-line change ranges.

Refreshes happen after operations and when the window regains focus; there is
no background polling.

## Security model

- CSP restricts scripts to the bundled app; images may load from HTTPS
  (avatars).
- The webview capability set only allows window controls, folder pickers and
  logging. Filesystem, network and process access live behind Rust commands
  that validate their input.
- Destructive operations require explicit user action and confirmation:
  discard moves files to the trash, force push uses `--force-with-lease`,
  unmerged branch deletion and stash drops always ask.
