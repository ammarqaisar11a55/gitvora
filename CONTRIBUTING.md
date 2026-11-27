# Contributing to Gitvora

Thanks for helping! Bug reports, ideas and pull requests are all welcome.

## Reporting bugs

Open an issue with:

- What you did, what you expected and what happened.
- Your distribution, desktop and session type, plus how you installed Gitvora.
  **Settings › Advanced › Copy diagnostics** collects all of this for you.
- Relevant log lines (Settings › Advanced › Show recent log). Logs never
  contain access tokens, but check them before posting anyway.

## Development setup

Follow [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Before opening a pull
request, run:

```bash
npm run typecheck && npm test
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

## Guidelines

- **Use the official Git.** New features call the git CLI through
  `git::runner`. Never build shell strings. Validate every user-provided ref,
  path or URL with `git::validate`.
- **Never lose user data.** Destructive actions need explicit user intent and
  a confirmation. Prefer recoverable options (trash, `--force-with-lease`).
- **Keep secrets in Rust.** Tokens stay in the keyring and the backend and are
  never sent to the webview or written to logs.
- **Match the design system.** Use the CSS variables and component classes in
  `src/styles/index.css`, and check both light and dark themes.
- **Add tests** for parsers and git operations. Integration tests use temporary
  repositories (`src-tauri/tests/`).
- **Keep commits focused**, using Conventional Commit subjects. Do not add
  generated or tool-attribution trailers to commit messages.

## Pull requests

1. Fork and create a branch from `main`.
2. Make your change with tests and documentation.
3. Update `CHANGELOG.md` under *Unreleased*.
4. Open the pull request and describe the change and how you tested it.

By contributing you agree that your work is released under the MIT license.
