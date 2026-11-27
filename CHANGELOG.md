# Changelog

All notable changes to Gitvora are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-11-27

### Added
- Git engine built on the system / bundled git CLI: porcelain v2 status, unified
  diff parsing, history, branches, remotes, stashes, tags, worktrees,
  submodules and Git LFS detection, with cancellable progress reporting.
- Changes view: staging and unstaging per file or all files, discard to the
  desktop trash, ignore rules, conflict resolution (ours / theirs / merge tool /
  mark resolved), stash browser, commit with summary, description, amend and
  undo.
- Diff viewer: unified and side-by-side modes, line numbers, syntax
  highlighting, intra-line highlights, whitespace toggle, wrapping, hunk
  navigation, image and binary handling, large-diff protection.
- History view: paginated history, search, branch comparison (ahead / behind),
  unpushed markers, tags, revert, cherry-pick, reset, check out, create branch
  or tag from commit.
- Branch management: create (from current, default or a commit), switch with
  stash-or-bring prompt, rename, delete (local and remote), merge and squash
  merge, upstream tracking.
- Remote sync: fetch, pull (merge / rebase prompt on divergence), push,
  publish branch, force push with lease after confirmation, rejected-push
  recovery, remote management.
- GitHub and GitHub Enterprise: device-flow and token sign-in with keyring
  storage, multiple accounts, repository browsing and cloning, publishing,
  pull request list with CI status and creation.
- GitLab, Bitbucket and generic remotes: provider detection and browser
  links for merge requests.
- Settings: accounts, editor and merge tool, Git identity and defaults, theme
  (light / dark / system), zoom, diff preferences, prompts, configurable
  keyboard shortcuts, diagnostics, logs, cache and update checks.
- Custom title bar with application menu, drag-and-drop to add repositories,
  onboarding flow.
- Strictly confined Snap package (core26) and CI workflows.
