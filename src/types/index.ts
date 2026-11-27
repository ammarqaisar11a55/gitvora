// Types mirroring the serialized Rust structures (camelCase).

export type ErrorKind =
  | "git"
  | "gitNotFound"
  | "notRepository"
  | "nonFastForward"
  | "divergent"
  | "authentication"
  | "hostKey"
  | "conflict"
  | "localChangesOverwritten"
  | "network"
  | "repositoryNotFound"
  | "noUpstream"
  | "nothingToCommit"
  | "hookFailed"
  | "cancelled"
  | "invalidInput"
  | "notFound"
  | "io"
  | "api"
  | "credentials"
  | "internal";

export interface AppErrorPayload {
  kind: ErrorKind;
  message: string;
  detail?: string;
}

// ------------------------------------------------------------- app state

export interface RepositoryEntry {
  path: string;
  name: string;
  addedAt: number;
  lastOpenedAt: number;
  group?: string | null;
}

export type ThemePreference = "light" | "dark" | "system";

export interface Preferences {
  theme: ThemePreference;
  editor: string;
  customEditorCommand: string;
  mergeTool: string;
  diffView: "unified" | "split";
  diffIgnoreWhitespace: boolean;
  diffTabSize: number;
  diffWrap: boolean;
  loadAvatars: boolean;
  confirmDiscard: boolean;
  confirmForcePush: boolean;
  confirmRemoveRepository: boolean;
  confirmUndoCommit: boolean;
  defaultCloneDir: string;
  nativeTitleBar: boolean;
  uiScale: number;
  checkForUpdates: boolean;
  lastUpdateCheck: number;
  shortcuts: Record<string, string>;
  githubClientId: string;
  sidebarWidth: number;
  showStashHint: boolean;
}

export interface Account {
  id: string;
  kind: "github" | "enterprise";
  webUrl: string;
  apiUrl: string;
  login: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  addedAt: number;
}

export interface PersistedState {
  version: number;
  repositories: RepositoryEntry[];
  selectedRepository: string | null;
  lastTab: Record<string, string>;
  preferences: Preferences;
  accounts: Account[];
  onboardingComplete: boolean;
}

export interface Bootstrap {
  state: PersistedState;
  git: { path: string; version: string } | null;
  gitError: AppErrorPayload | null;
  appVersion: string;
  inSnap: boolean;
  deviceFlowAvailable: boolean;
}

// ------------------------------------------------------------- git

export type ChangeKind = "modified" | "added" | "deleted" | "renamed" | "copied" | "typeChanged" | "untracked" | "conflicted";

export interface FileChange {
  path: string;
  oldPath: string | null;
  indexStatus: string;
  worktreeStatus: string;
  kind: ChangeKind;
  staged: boolean;
  unstaged: boolean;
  conflict: string | null;
  submodule: boolean;
}

export type OperationKind = "none" | "merge" | "rebase" | "cherryPick" | "revert";

export interface OperationState {
  kind: OperationKind;
  mergeHeadName: string | null;
  rebaseStep: [number, number] | null;
  rebaseOnto: string | null;
}

export interface RepositoryStatus {
  branch: string | null;
  headOid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: FileChange[];
  operation: OperationState;
  stashCount: number;
}

export type DiffLineKind = "context" | "add" | "delete" | "noNewline";

export interface DiffLine {
  kind: DiffLineKind;
  content: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  section: string;
  lines: DiffLine[];
}

export type DiffFileStatus = "added" | "deleted" | "modified" | "renamed" | "copied";

export interface FileDiff {
  oldPath: string | null;
  newPath: string | null;
  status: DiffFileStatus;
  binary: boolean;
  oldMode: string | null;
  newMode: string | null;
  similarity: number | null;
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  tooLarge: boolean;
}

export interface Commit {
  sha: string;
  shortSha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: number;
  committerName: string;
  committerEmail: string;
  committerDate: number;
  summary: string;
  body: string;
  refs: string[];
}

export interface CommitFile {
  path: string;
  oldPath: string | null;
  status: string;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
}

export interface Branch {
  name: string;
  refName: string;
  isRemote: boolean;
  isCurrent: boolean;
  remote: string | null;
  upstream: string | null;
  upstreamGone: boolean;
  ahead: number;
  behind: number;
  sha: string;
  lastCommitDate: number;
  lastCommitSummary: string;
  lastCommitAuthor: string;
}

export interface Remote {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export type ProviderKind = "gitHub" | "gitHubEnterprise" | "gitLab" | "bitbucket" | "generic";

export interface HostedRepository {
  kind: ProviderKind;
  host: string;
  owner: string;
  name: string;
  webUrl: string;
  protocol: string;
}

export interface RemoteInfo extends Remote {
  hosted: HostedRepository | null;
  accountId: string | null;
}

export interface Submodule {
  path: string;
  sha: string;
  state: "upToDate" | "notInitialized" | "modified" | "conflict";
  describe: string | null;
}

export interface LfsInfo {
  used: boolean;
  installed: boolean;
  version: string | null;
  trackedFiles: number | null;
}

export interface Worktree {
  path: string;
  head: string | null;
  branch: string | null;
  bare: boolean;
  detached: boolean;
  locked: boolean;
  prunable: boolean;
  isMain: boolean;
}

export interface RepositoryInfo {
  path: string;
  name: string;
  gitDir: string;
  remotes: RemoteInfo[];
  submodules: Submodule[];
  lfs: LfsInfo;
  shallow: boolean;
  worktrees: Worktree[];
  hasHooks: boolean;
}

export interface StashEntry {
  name: string;
  index: number;
  sha: string;
  message: string;
  branch: string | null;
  date: number;
}

export interface Tag {
  name: string;
  target: string;
  annotated: boolean;
  message: string;
  date: number;
}

export interface ConfigEntry {
  scope: string;
  origin: string;
  key: string;
  value: string;
}

export interface GlobalGitConfig {
  userName: string | null;
  userEmail: string | null;
  defaultBranch: string | null;
  editor: string | null;
  mergeTool: string | null;
  pullRebase: string | null;
  gpgSign: string | null;
  credentialHelper: string | null;
}

export interface BlobPreview {
  mime: string;
  size: number;
  data: string | null;
}

export interface ProgressEvent {
  opId: string;
  percent: number | null;
  text: string;
}

export type PullStrategy = "default" | "merge" | "rebase" | "fastForwardOnly";
export type ForceMode = "none" | "withLease";

// ------------------------------------------------------------- GitHub

export interface GitHubRepository {
  name: string;
  fullName: string;
  owner: string;
  ownerAvatarUrl: string | null;
  private: boolean;
  fork: boolean;
  archived: boolean;
  htmlUrl: string;
  cloneUrl: string;
  sshUrl: string;
  description: string | null;
  defaultBranch: string | null;
  updatedAt: string | null;
  parentFullName: string | null;
  canPush: boolean | null;
  stars: number | null;
}

export interface Organization {
  login: string;
  avatarUrl?: string | null;
}

export interface PullRequest {
  number: number;
  title: string;
  state: string;
  draft: boolean;
  merged: boolean;
  htmlUrl: string;
  author: string | null;
  authorAvatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
  headRef: string;
  headSha: string;
  headRepo: string | null;
  baseRef: string;
  body: string | null;
  checks: "success" | "failure" | "pending" | null;
}

export interface DeviceFlowStart {
  userCode: string;
  verificationUri: string;
  deviceCode: string;
  interval: number;
  expiresIn: number;
}

export interface AccountStatus {
  accountId: string;
  status: "ok" | "missingToken" | "invalid" | "offline" | "keyringUnavailable";
  message: string | null;
}

// ------------------------------------------------------------- system

export interface EditorInfo {
  id: string;
  name: string;
  command: string;
}

export interface Diagnostics {
  appVersion: string;
  tauriVersion: string;
  gitPath: string | null;
  gitVersion: string | null;
  gitLfsVersion: string | null;
  os: string;
  kernel: string;
  desktop: string;
  sessionType: string;
  snap: string | null;
  keyringAvailable: boolean;
  configDir: string;
  logDir: string;
  cacheDir: string;
  cacheSize: number;
  stateFile: string;
  repositoryCount: number;
  accountCount: number;
}

export interface UpdateInfo {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  url: string | null;
  managedBy: string | null;
}

export interface DiscardResult {
  trashed: string[];
}

export type LineAction = "stage" | "unstage" | "discard";

export type TodoAction = "pick" | "reword" | "squash" | "fixup" | "drop";

export interface TodoItem {
  sha: string;
  action: TodoAction;
  message: string | null;
}

export interface TrampolinePrompt {
  id: number;
  kind: "credentials" | "password" | "passphrase" | "hostKey" | "text";
  title: string;
  message: string;
  host: string | null;
  username: string | null;
  operation: string;
  canRemember: boolean;
}
