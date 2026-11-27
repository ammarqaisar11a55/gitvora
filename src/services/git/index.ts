// Frontend API for repository and git commands. Every function maps to a Rust command.
import { call } from "@/services/ipc";
import type {
  Branch,
  BlobPreview,
  Commit,
  CommitFile,
  ConfigEntry,
  DiscardResult,
  FileChange,
  FileDiff,
  ForceMode,
  GlobalGitConfig,
  LineAction,
  TodoItem,
  PullStrategy,
  Remote,
  RepositoryEntry,
  RepositoryInfo,
  RepositoryStatus,
  StashEntry,
  Tag,
  Worktree,
} from "@/types";

export interface DiffFlags {
  ignoreWhitespace?: boolean;
  force?: boolean;
}

export type WorkingSide = "unstaged" | "staged" | "untracked" | "conflicted";

export const repositories = {
  add: (path: string) => call<RepositoryEntry>("repo_add", { path }),
  remove: (path: string) => call<void>("repo_remove", { path }),
  select: (path: string | null) => call<void>("repo_select", { path }),
  setGroup: (path: string, group: string | null) => call<void>("repo_set_group", { path, group }),
  create: (request: {
    parent: string;
    name: string;
    description?: string;
    defaultBranch?: string;
    readme: boolean;
    gitignore?: string | null;
    license?: string | null;
  }) => call<RepositoryEntry>("repo_create", { request }),
  initExisting: (path: string, defaultBranch?: string) => call<RepositoryEntry>("repo_init_existing", { path, defaultBranch }),
  clone: (request: { url: string; parent: string; name?: string; branch?: string; accountId?: string | null; opId: string }) =>
    call<RepositoryEntry>("repo_clone", { request }),
  cancel: (opId: string) => call<boolean>("repo_cancel_operation", { opId }),
  scan: (root: string, depth?: number) => call<string[]>("repo_scan", { root, depth }),
  info: (repo: string) => call<RepositoryInfo>("repo_info", { repo }),
  readGitignore: (repo: string) => call<string>("repo_read_gitignore", { repo }),
  writeGitignore: (repo: string, content: string) => call<void>("repo_write_gitignore", { repo, content }),
};

export const git = {
  status: (repo: string) => call<RepositoryStatus>("git_status", { repo }),
  workingDiff: (repo: string, path: string, oldPath: string | null, side: WorkingSide, flags?: DiffFlags) =>
    call<FileDiff>("git_working_diff", { repo, path, oldPath, side, flags }),
  commitDiff: (repo: string, sha: string, path: string, oldPath: string | null, flags?: DiffFlags) =>
    call<FileDiff>("git_commit_diff", { repo, sha, path, oldPath, flags }),
  rangeDiff: (repo: string, from: string, to: string, path: string, oldPath: string | null, flags?: DiffFlags) =>
    call<FileDiff>("git_range_diff", { repo, from, to, path, oldPath, flags }),
  blobPreview: (repo: string, source: string, path: string) => call<BlobPreview>("git_blob_preview", { repo, source, path }),

  stage: (repo: string, paths: string[]) => call<void>("git_stage", { repo, paths }),
  unstage: (repo: string, paths: string[]) => call<void>("git_unstage", { repo, paths }),
  stageAll: (repo: string) => call<void>("git_stage_all", { repo }),
  unstageAll: (repo: string) => call<void>("git_unstage_all", { repo }),
  discard: (repo: string, files: FileChange[], permanent = false) =>
    call<DiscardResult>("git_discard", {
      repo,
      permanent,
      items: files.map((f) => ({ path: f.path, oldPath: f.oldPath, kind: f.kind })),
    }),
  ignore: (repo: string, pattern: string) => call<void>("git_ignore", { repo, pattern }),

  applyLines: (
    repo: string,
    request: { path: string; oldPath: string | null; kind: string; action: LineAction; hunkHeaders: string[]; lines: [number, number][]; ignoreWhitespace: boolean },
  ) => call<void>("git_apply_lines", { repo, request }),
  rebaseOnto: (repo: string, upstream: string) => call<void>("git_rebase_onto", { repo, upstream }),
  rebaseInteractive: (repo: string, items: TodoItem[]) => call<void>("git_rebase_interactive", { repo, items }),
  commit: (repo: string, request: { summary: string; description?: string; amend: boolean; allowEmpty?: boolean; noVerify?: boolean }) =>
    call<string>("git_commit", { repo, request }),
  undoCommit: (repo: string) => call<void>("git_undo_commit", { repo }),
  identity: (repo: string) => call<{ name: string | null; email: string | null }>("git_identity", { repo }),
  log: (repo: string, opts: { rev?: string; skip: number; limit: number; path?: string; search?: string }) =>
    call<Commit[]>("git_log", { repo, ...opts }),
  commitFiles: (repo: string, sha: string) => call<CommitFile[]>("git_commit_files", { repo, sha }),
  rangeFiles: (repo: string, from: string, to: string) => call<CommitFile[]>("git_range_files", { repo, from, to }),
  revList: (repo: string, include: string, exclude: string, limit?: number) =>
    call<string[]>("git_rev_list", { repo, include, exclude, limit }),
  aheadBehind: (repo: string, a: string, b: string) => call<[number, number]>("git_ahead_behind", { repo, a, b }),

  branches: (repo: string) => call<Branch[]>("git_branches", { repo }),
  createBranch: (repo: string, name: string, startPoint: string | null, checkout: boolean) =>
    call<void>("git_branch_create", { repo, name, startPoint, checkout }),
  checkout: (repo: string, name: string, isRemote: boolean) => call<void>("git_checkout", { repo, name, isRemote }),
  checkoutCommit: (repo: string, sha: string) => call<void>("git_checkout_commit", { repo, sha }),
  renameBranch: (repo: string, oldName: string, newName: string) =>
    call<void>("git_branch_rename", { repo, old: oldName, new: newName }),
  deleteBranch: (repo: string, name: string, force: boolean, remote: string | null) =>
    call<void>("git_branch_delete", { repo, name, force, remote }),
  deleteRemoteBranch: (repo: string, remote: string, name: string) => call<void>("git_delete_remote_branch", { repo, remote, name }),
  setUpstream: (repo: string, branch: string, upstream: string | null) => call<void>("git_set_upstream", { repo, branch, upstream }),

  merge: (repo: string, branch: string, squash = false, noFf = false) => call<void>("git_merge", { repo, branch, squash, noFf }),
  sequencer: (repo: string, action: "abort" | "continue" | "skip") => call<void>("git_sequencer", { repo, action }),
  revert: (repo: string, sha: string) => call<void>("git_revert", { repo, sha }),
  cherryPick: (repo: string, shas: string[]) => call<void>("git_cherry_pick", { repo, shas }),
  reset: (repo: string, sha: string, mode: "soft" | "mixed") => call<void>("git_reset", { repo, sha, mode }),
  markResolved: (repo: string, paths: string[]) => call<void>("git_mark_resolved", { repo, paths }),
  checkoutConflictSide: (repo: string, path: string, side: "ours" | "theirs") =>
    call<void>("git_checkout_conflict_side", { repo, path, side }),
  openMergetool: (repo: string, path: string) => call<void>("git_open_mergetool", { repo, path }),

  remotes: (repo: string) => call<Remote[]>("git_remotes", { repo }),
  addRemote: (repo: string, name: string, url: string) => call<void>("git_remote_add", { repo, name, url }),
  setRemoteUrl: (repo: string, name: string, url: string) => call<void>("git_remote_set_url", { repo, name, url }),
  removeRemote: (repo: string, name: string) => call<void>("git_remote_remove", { repo, name }),
  renameRemote: (repo: string, oldName: string, newName: string) => call<void>("git_remote_rename", { repo, old: oldName, new: newName }),
  fetch: (repo: string, remote: string | null, opId: string) => call<void>("git_fetch", { repo, remote, opId }),
  pull: (repo: string, remote: string, branch: string | null, strategy: PullStrategy, opId: string) =>
    call<void>("git_pull", { repo, remote, branch, strategy, opId }),
  push: (repo: string, remote: string, branch: string, setUpstream: boolean, force: ForceMode, opId: string) =>
    call<void>("git_push", { repo, remote, branch, setUpstream, force, opId }),

  stashList: (repo: string) => call<StashEntry[]>("git_stash_list", { repo }),
  stashPush: (repo: string, message?: string, paths?: string[]) => call<void>("git_stash_push", { repo, message, paths }),
  stashApply: (repo: string, index: number, pop: boolean) => call<void>("git_stash_apply", { repo, index, pop }),
  stashDrop: (repo: string, index: number) => call<void>("git_stash_drop", { repo, index }),
  stashFiles: (repo: string, index: number) => call<CommitFile[]>("git_stash_files", { repo, index }),
  stashDiff: (repo: string, index: number, path: string) => call<FileDiff>("git_stash_diff", { repo, index, path }),

  tags: (repo: string) => call<Tag[]>("git_tags", { repo }),
  createTag: (repo: string, name: string, target: string, message?: string) => call<void>("git_tag_create", { repo, name, target, message }),
  deleteTag: (repo: string, name: string) => call<void>("git_tag_delete", { repo, name }),
  pushTag: (repo: string, remote: string, name: string, opId: string) => call<void>("git_tag_push", { repo, remote, name, opId }),
  deleteRemoteTag: (repo: string, remote: string, name: string) => call<void>("git_tag_delete_remote", { repo, remote, name }),

  worktrees: (repo: string) => call<Worktree[]>("git_worktrees", { repo }),
  addWorktree: (repo: string, path: string, opts: { branch?: string; newBranch?: string; start?: string }) =>
    call<void>("git_worktree_add", { repo, path, ...opts }),
  removeWorktree: (repo: string, path: string, force: boolean) => call<void>("git_worktree_remove", { repo, path, force }),
  pruneWorktrees: (repo: string) => call<void>("git_worktree_prune", { repo }),
  updateSubmodules: (repo: string, opId: string) => call<void>("git_submodule_update", { repo, opId }),

  globalConfig: () => call<GlobalGitConfig>("git_config_global"),
  setConfig: (key: string, value: string, scope: "global" | "local", repo?: string) =>
    call<void>("git_config_set", { key, value, scope, repo }),
  configList: (repo?: string) => call<ConfigEntry[]>("git_config_list", { repo }),
};

export const credentials = {
  respond: (id: number, response: { username?: string; password?: string; remember?: boolean; accept?: boolean } | null) =>
    call<void>("trampoline_respond", { id, response }),
  saved: () => call<string[]>("saved_credentials"),
  remove: (key: string) => call<void>("remove_saved_credential", { key }),
};
