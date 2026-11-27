// Development-only preview harness.
//
// When the frontend is opened in a normal browser via `npm run dev` (outside
// Tauri), this installs a mocked IPC layer with sample data so the UI can be
// inspected and styled. It is never included in production builds: main.tsx
// only imports it behind `import.meta.env.DEV` and a missing Tauri runtime.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

const now = Math.floor(Date.now() / 1000);
const repo = "/home/dev/Projects/gitvora-demo";

const files = [
  { path: "src/app/main.ts", oldPath: null, indexStatus: ".", worktreeStatus: "M", kind: "modified", staged: false, unstaged: true, conflict: null, submodule: false },
  { path: "src/components/Button.tsx", oldPath: null, indexStatus: "M", worktreeStatus: ".", kind: "modified", staged: true, unstaged: false, conflict: null, submodule: false },
  { path: "docs/guide.md", oldPath: null, indexStatus: ".", worktreeStatus: "?", kind: "untracked", staged: false, unstaged: true, conflict: null, submodule: false },
  { path: "old/legacy.js", oldPath: null, indexStatus: "D", worktreeStatus: ".", kind: "deleted", staged: true, unstaged: false, conflict: null, submodule: false },
  { path: "src/util/format.ts", oldPath: "src/util/fmt.ts", indexStatus: "R", worktreeStatus: ".", kind: "renamed", staged: true, unstaged: false, conflict: null, submodule: false },
];

const commits = Array.from({ length: 40 }, (_, i) => ({
  sha: (i.toString(16).padStart(2, "0") + "a1b2c3d4e5f60718293a4b5c6d7e8f901234").slice(0, 40),
  shortSha: (i.toString(16).padStart(2, "0") + "a1b2c").slice(0, 7),
  parents: i === 39 ? [] : ["p"],
  authorName: ["Ada Lovelace", "Linus Torvalds", "Grace Hopper"][i % 3],
  authorEmail: ["ada@example.com", "linus@example.com", "grace@example.com"][i % 3],
  authorDate: now - i * 5400,
  committerName: "Ada Lovelace",
  committerEmail: "ada@example.com",
  committerDate: now - i * 5400,
  summary: ["Add split diff view", "Fix crash when opening empty repository", "Improve branch filtering", "Update dependencies", "Refactor status parser"][i % 5],
  body: i % 4 === 0 ? "This change introduces a side-by-side diff mode\nwith synchronized scrolling." : "",
  refs: i === 0 ? ["HEAD -> main", "origin/main"] : i === 6 ? ["tag: v0.1.0"] : [],
}));

const diff = {
  oldPath: "src/app/main.ts",
  newPath: "src/app/main.ts",
  status: "modified",
  binary: false,
  oldMode: null,
  newMode: null,
  similarity: null,
  additions: 4,
  deletions: 2,
  tooLarge: false,
  hunks: [
    {
      header: "@@ -10,8 +10,10 @@ export function bootstrap(config: Config) {",
      oldStart: 10,
      oldCount: 8,
      newStart: 10,
      newCount: 10,
      section: "export function bootstrap(config: Config) {",
      lines: [
        { kind: "context", content: "  const app = createApp(config);", oldLine: 10, newLine: 10 },
        { kind: "context", content: "  // Register services before mounting.", oldLine: 11, newLine: 11 },
        { kind: "delete", content: "  app.use(router, { history: false });", oldLine: 12, newLine: null },
        { kind: "delete", content: "  const timeout = 3000;", oldLine: 13, newLine: null },
        { kind: "add", content: "  app.use(router, { history: true });", oldLine: null, newLine: 12 },
        { kind: "add", content: "  const timeout = 5000;", oldLine: null, newLine: 13 },
        { kind: "add", content: "  app.use(telemetry, { enabled: false });", oldLine: null, newLine: 14 },
        { kind: "context", content: "", oldLine: 14, newLine: 15 },
        { kind: "context", content: '  return app.mount("#root");', oldLine: 15, newLine: 16 },
        { kind: "add", content: "  // mounted", oldLine: null, newLine: 17 },
        { kind: "context", content: "}", oldLine: 16, newLine: 18 },
      ],
    },
  ],
};

// A second, different diff for commits in the History view.
const commitDiff = {
  oldPath: "src/git/remote.rs",
  newPath: "src/git/remote.rs",
  status: "modified",
  binary: false,
  oldMode: null,
  newMode: null,
  similarity: null,
  additions: 6,
  deletions: 3,
  tooLarge: false,
  hunks: [
    {
      header: "@@ -142,12 +142,15 @@ pub async fn push(",
      oldStart: 142,
      oldCount: 12,
      newStart: 142,
      newCount: 15,
      section: "pub async fn push(",
      lines: [
        { kind: "context", content: "    validate::remote_name(remote)?;", oldLine: 142, newLine: 142 },
        { kind: "context", content: "    validate::ref_name(branch)?;", oldLine: 143, newLine: 143 },
        { kind: "delete", content: '    let mut args = vec!["push"];', oldLine: 144, newLine: null },
        { kind: "add", content: '    let mut args = vec!["push", "--progress"];', oldLine: null, newLine: 144 },
        { kind: "context", content: "    if set_upstream {", oldLine: 145, newLine: 145 },
        { kind: "context", content: '        args.push("--set-upstream");', oldLine: 146, newLine: 146 },
        { kind: "context", content: "    }", oldLine: 147, newLine: 147 },
        { kind: "delete", content: "    if force {", oldLine: 148, newLine: null },
        { kind: "delete", content: '        args.push("--force");', oldLine: 149, newLine: null },
        { kind: "add", content: "    // Never overwrite commits we haven't fetched.", oldLine: null, newLine: 148 },
        { kind: "add", content: "    if force == ForceMode::WithLease {", oldLine: null, newLine: 149 },
        { kind: "add", content: '        args.push("--force-with-lease");', oldLine: null, newLine: 150 },
        { kind: "context", content: "    }", oldLine: 150, newLine: 151 },
        { kind: "context", content: "    args.push(remote);", oldLine: 151, newLine: 152 },
        { kind: "add", content: '    let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");', oldLine: null, newLine: 153 },
        { kind: "add", content: "    args.push(&refspec);", oldLine: null, newLine: 154 },
        { kind: "context", content: "    git.run_with(repo, &args, opts).await?;", oldLine: 152, newLine: 155 },
        { kind: "context", content: "    Ok(())", oldLine: 153, newLine: 156 },
      ],
    },
  ],
};

const branches = [
  { name: "main", refName: "refs/heads/main", isRemote: false, isCurrent: true, remote: null, upstream: "origin/main", upstreamGone: false, ahead: 2, behind: 0, sha: "a", lastCommitDate: now - 600, lastCommitSummary: "x", lastCommitAuthor: "Ada" },
  { name: "feature/split-diff", refName: "refs/heads/feature/split-diff", isRemote: false, isCurrent: false, remote: null, upstream: null, upstreamGone: false, ahead: 0, behind: 0, sha: "b", lastCommitDate: now - 86400, lastCommitSummary: "x", lastCommitAuthor: "Ada" },
  { name: "fix/crash", refName: "refs/heads/fix/crash", isRemote: false, isCurrent: false, remote: null, upstream: "origin/fix/crash", upstreamGone: true, ahead: 0, behind: 0, sha: "c", lastCommitDate: now - 3 * 86400, lastCommitSummary: "x", lastCommitAuthor: "Ada" },
  { name: "origin/main", refName: "refs/remotes/origin/main", isRemote: true, isCurrent: false, remote: "origin", upstream: null, upstreamGone: false, ahead: 0, behind: 0, sha: "a", lastCommitDate: now - 900, lastCommitSummary: "x", lastCommitAuthor: "Ada" },
  { name: "origin/release", refName: "refs/remotes/origin/release", isRemote: true, isCurrent: false, remote: "origin", upstream: null, upstreamGone: false, ahead: 0, behind: 0, sha: "d", lastCommitDate: now - 7 * 86400, lastCommitSummary: "x", lastCommitAuthor: "Ada" },
];

let preferences = {
  theme: (new URLSearchParams(location.search).get("theme") as string) || "light",
  editor: "system",
  customEditorCommand: "",
  mergeTool: "",
  diffView: (new URLSearchParams(location.search).get("diff") as string) || "unified",
  diffIgnoreWhitespace: false,
  diffTabSize: 4,
  diffWrap: false,
  loadAvatars: false,
  confirmDiscard: true,
  confirmForcePush: true,
  confirmRemoveRepository: true,
  confirmUndoCommit: false,
  defaultCloneDir: "",
  nativeTitleBar: false,
  uiScale: 1,
  checkForUpdates: false,
  lastUpdateCheck: 0,
  shortcuts: {},
  githubClientId: "",
  sidebarWidth: 260,
  showStashHint: true,
};

const empty = new URLSearchParams(location.search).has("empty");

export function installPreviewBackend() {
  mockWindows("main");
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "app_bootstrap":
        return {
          state: {
            version: 1,
            repositories: empty ? [] : [{ path: repo, name: "gitvora-demo", addedAt: now, lastOpenedAt: now, group: null }],
            selectedRepository: empty ? null : repo,
            lastTab: {},
            preferences,
            accounts: [],
            onboardingComplete: !new URLSearchParams(location.search).has("onboarding"),
          },
          git: { path: "/usr/bin/git", version: "2.53.0" },
          gitError: null,
          appVersion: "0.1.0-preview",
          inSnap: false,
          deviceFlowAvailable: false,
        };
      case "save_preferences":
        preferences = a.preferences as typeof preferences;
        return preferences;
      case "git_status":
        return { branch: "main", headOid: commits[0].sha, upstream: "origin/main", ahead: 2, behind: 0, files, operation: { kind: "none", mergeHeadName: null, rebaseStep: null, rebaseOnto: null }, stashCount: 1 };
      case "git_branches":
        return branches;
      case "git_rev_list":
        return [commits[0].sha, commits[1].sha];
      case "repo_info":
        return {
          path: repo,
          name: "gitvora-demo",
          gitDir: `${repo}/.git`,
          remotes: [{ name: "origin", fetchUrl: "https://github.com/example/gitvora-demo.git", pushUrl: "https://github.com/example/gitvora-demo.git", hosted: { kind: "gitHub", host: "github.com", owner: "example", name: "gitvora-demo", webUrl: "https://github.com/example/gitvora-demo", protocol: "https" }, accountId: null }],
          submodules: [],
          lfs: { used: false, installed: true, version: "git-lfs/3.6", trackedFiles: null },
          shallow: false,
          worktrees: [],
          hasHooks: false,
        };
      case "git_stash_list":
        return [{ name: "stash@{0}", index: 0, sha: "s1", message: "On main: experiment", branch: "main", date: now - 7200 }];
      case "git_tags":
        return [{ name: "v0.1.0", target: commits[6].sha, annotated: true, message: "First preview", date: now - 86400 * 2 }];
      case "git_log":
        return (a.skip as number) > 0 ? [] : commits;
      case "git_identity":
        return { name: "Ada Lovelace", email: "ada@example.com" };
      case "git_commit_diff":
        return { ...commitDiff, oldPath: a.path, newPath: a.path };
      case "git_working_diff":
      case "git_stash_diff":
        return { ...diff, oldPath: a.path, newPath: a.path };
      case "git_commit_files":
      case "git_stash_files":
        return [
          { path: "src/git/remote.rs", oldPath: null, status: "M", additions: 6, deletions: 3, binary: false },
          { path: "src/git/runner.rs", oldPath: null, status: "M", additions: 12, deletions: 4, binary: false },
          { path: "assets/logo.png", oldPath: null, status: "M", additions: null, deletions: null, binary: true },
        ];
      case "git_ahead_behind":
        return [2, 3];
      case "default_clone_dir":
        return "/home/dev/Projects";
      case "detect_editors":
        return [{ id: "vscode", name: "Visual Studio Code", command: "/usr/bin/code" }];
      case "git_config_global":
        return { userName: "Ada Lovelace", userEmail: "ada@example.com", defaultBranch: "main", editor: null, mergeTool: null, pullRebase: null, gpgSign: null, credentialHelper: "cache" };
      case "git_config_list":
        return [{ scope: "global", origin: "file:/home/dev/.gitconfig", key: "user.name", value: "Ada Lovelace" }];
      case "diagnostics":
        return { appVersion: "0.1.0", tauriVersion: "2.x", gitPath: "/usr/bin/git", gitVersion: "2.53.0", gitLfsVersion: null, os: "Ubuntu 26.04", kernel: "7.0", desktop: "GNOME", sessionType: "wayland", snap: null, keyringAvailable: true, configDir: "~/.config/gitvora", logDir: "~/.local/share/gitvora/logs", cacheDir: "~/.cache/gitvora", cacheSize: 1024, stateFile: "~/.config/gitvora/state.json", repositoryCount: 1, accountCount: 0 };
      case "plugin:event|listen":
        return 1;
      default:
        return null;
    }
  });
}
