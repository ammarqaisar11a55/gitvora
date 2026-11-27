// User-facing repository operations: run git commands, show progress, refresh
// state and turn failures into helpful prompts.
import { git, repositories } from "@/services/git";
import { system } from "@/services/filesystem";
import { newOpId, toAppError, type AppError } from "@/services/ipc";
import { confirmAction } from "@/components/common/ConfirmDialog";
import { chooseAction } from "@/components/common/ChoiceDialog";
import { defaultRemote, useRepo } from "./repo";
import { useApp } from "./app";
import { openDialog, toast, useUi } from "./ui";
import type { FileChange, PullStrategy, TodoItem } from "@/types";

const AUTOSTASH_PREFIX = "gitvora-autostash:";

function repoPath(): string {
  const p = useRepo.getState().path;
  if (!p) throw new Error("No repository is open.");
  return p;
}

/** Show an error toast with a recovery action when we know one. */
export function reportError(title: string, e: unknown) {
  const err = toAppError(e);
  if (err.kind === "cancelled") {
    toast({ kind: "info", title: "Cancelled", message: title });
    return;
  }
  const actions = [];
  if (err.kind === "authentication") {
    actions.push({ label: "Accounts…", run: () => useUi.getState().openSettings("accounts") });
  }
  if (err.kind === "gitNotFound") {
    actions.push({ label: "Diagnostics", run: () => useUi.getState().openSettings("advanced") });
  }
  toast({ kind: "error", title, message: err.message, detail: err.detail, actions });
}

/** Run a short operation with busy state, refresh afterwards and report errors. */
export async function run<T>(label: string, fn: (repo: string) => Promise<T>, opts: { success?: string; refresh?: boolean } = {}) {
  const repo = repoPath();
  const store = useRepo.getState();
  store.setBusy(label);
  try {
    const result = await fn(repo);
    if (opts.success) toast({ kind: "success", title: opts.success });
    return result;
  } catch (e) {
    reportError(label, e);
    return undefined;
  } finally {
    useRepo.getState().setBusy(null);
    if (opts.refresh !== false && useRepo.getState().path === repo) await useRepo.getState().refreshAll();
  }
}

/** Run a long operation that reports progress and can be cancelled. */
export async function withProgress<T>(title: string, fn: (opId: string) => Promise<T>, cancellable = true): Promise<T> {
  const opId = newOpId("op");
  useUi.getState().setProgress({ opId, title, percent: null, text: "", cancellable });
  try {
    return await fn(opId);
  } finally {
    useUi.getState().clearProgress(opId);
  }
}

// ------------------------------------------------------------------ staging

export async function stage(paths: string[]) {
  await run("Stage files", (r) => git.stage(r, paths));
}
export async function unstage(paths: string[]) {
  await run("Unstage files", (r) => git.unstage(r, paths));
}
export async function stageAll() {
  await run("Stage all changes", (r) => git.stageAll(r));
}
export async function unstageAll() {
  await run("Unstage all changes", (r) => git.unstageAll(r));
}

export async function discard(files: FileChange[], all = false) {
  if (files.length === 0) return;
  const prefs = useApp.getState().preferences;
  if (prefs?.confirmDiscard !== false) {
    const what = all ? "all changes" : files.length === 1 ? `changes to “${files[0].path}”` : `changes to ${files.length} files`;
    const { ok, dontAsk } = await confirmAction({
      title: all ? "Discard all changes" : "Discard changes",
      message: `Are you sure you want to discard ${what}? Files are restored to their last committed state. Current contents are moved to the desktop trash so you can recover them.`,
      confirmLabel: all ? "Discard all changes" : "Discard changes",
      danger: true,
      dontAskLabel: "Do not show this message again",
    });
    if (!ok) return;
    if (dontAsk) void useApp.getState().savePreferences({ confirmDiscard: false });
  }
  const repo = repoPath();
  useRepo.getState().setBusy("Discard changes");
  try {
    const res = await git.discard(repo, files, false);
    if (res.trashed.length > 0) toast({ kind: "info", title: "Changes discarded", message: `${res.trashed.length} file(s) moved to the trash.` });
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "io" && err.message.includes("trash")) {
      const { ok } = await confirmAction({
        title: "Discard permanently?",
        message: "The files could not be moved to the trash. Discard the changes permanently? This cannot be undone.",
        confirmLabel: "Discard permanently",
        danger: true,
      });
      if (ok) {
        try {
          await git.discard(repo, files, true);
        } catch (e2) {
          reportError("Discard changes", e2);
        }
      }
    } else {
      reportError("Discard changes", err);
    }
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

export async function ignorePath(pattern: string) {
  await run("Ignore file", (r) => git.ignore(r, pattern), { success: `Added “${pattern}” to .gitignore` });
}

// ------------------------------------------------------------------ commits

export async function commit(summary: string, description: string, amend: boolean, noVerify = false): Promise<boolean> {
  const repo = repoPath();
  const store = useRepo.getState();
  store.setBusy("Commit");
  try {
    await git.commit(repo, { summary, description, amend, allowEmpty: amend, noVerify });
    useRepo.getState().clearDraft();
    return true;
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "hookFailed") {
      useRepo.getState().setBusy(null);
      // Like GitHub Desktop: show the hook output and let the user decide.
      const choice = await chooseAction<"bypass">({
        title: "Commit hook failed",
        message: `${err.message}\n\n${(err.detail ?? "").trim().split("\n").slice(-25).join("\n")}`,
        choices: [{ value: "bypass", label: "Commit without hooks", danger: true }],
      });
      if (choice === "bypass") return await commit(summary, description, amend, true);
    } else {
      reportError(amend ? "Amend commit failed" : "Commit failed", err);
    }
    return false;
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

export async function undoLastCommit() {
  const { commits, unpushed, status } = useRepo.getState();
  const head = commits[0];
  if (!head) return;
  const pushed = status?.upstream && !unpushed.has(head.sha);
  if (pushed || useApp.getState().preferences?.confirmUndoCommit) {
    const { ok } = await confirmAction({
      title: "Undo commit",
      message: pushed
        ? `“${head.summary}” has already been pushed. Undoing it locally means you will need to force push to update the remote. Continue?`
        : `Undo “${head.summary}”? Its changes will be kept as staged changes.`,
      confirmLabel: "Undo",
      danger: !!pushed,
    });
    if (!ok) return;
  }
  const done = await run("Undo commit", (r) => git.undoCommit(r));
  if (done !== undefined) {
    useRepo.getState().setDraft({ summary: head.summary, description: head.body, amend: false });
  }
}

// ------------------------------------------------------------------ branches

async function hasUncommittedChanges(): Promise<boolean> {
  await useRepo.getState().refreshStatus();
  return (useRepo.getState().status?.files.length ?? 0) > 0;
}

export async function switchBranch(name: string, isRemote = false) {
  const repo = repoPath();
  const current = useRepo.getState().status?.branch;
  useUi.getState().setFoldout(null);
  if (await hasUncommittedChanges()) {
    const target = isRemote ? name.split("/").slice(1).join("/") : name;
    const choice = await chooseAction<"stash" | "bring">({
      title: "Switch branch",
      message: `You have uncommitted changes on ${current ?? "the current commit"}. What would you like to do with them?`,
      stacked: true,
      choices: [
        { value: "stash", label: `Leave my changes on ${current ?? "this commit"}`, description: "Your changes will be stashed and restored when you return.", primary: true },
        { value: "bring", label: `Bring my changes to ${target}`, description: "Your in-progress work will follow you to the new branch." },
      ],
    });
    if (!choice) return;
    if (choice === "stash") {
      try {
        await git.stashPush(repo, `${AUTOSTASH_PREFIX}${current ?? "detached"}`);
      } catch (e) {
        reportError("Could not stash changes", e);
        return;
      }
    }
  }
  const ok = await run(`Switch to ${name}`, (r) => git.checkout(r, name, isRemote));
  if (ok === undefined) return;
  await offerAutostashRestore();
}

/** If we auto-stashed changes for the branch we just switched to, offer to restore them. */
export async function offerAutostashRestore() {
  const { stashes, status } = useRepo.getState();
  const branch = status?.branch;
  if (!branch) return;
  const entry = stashes.find((s) => s.message.endsWith(`${AUTOSTASH_PREFIX}${branch}`));
  if (!entry) return;
  toast({
    kind: "info",
    title: "Stashed changes",
    message: `You have changes stashed on ${branch}.`,
    timeout: 10000,
    actions: [{ label: "Restore", run: () => void applyStash(entry.index, true) }],
  });
}

export async function createBranch(name: string, startPoint: string | null, checkout = true) {
  const done = await run(`Create branch ${name}`, (r) => git.createBranch(r, name, startPoint, checkout), {
    success: checkout ? `Switched to new branch ${name}` : `Created branch ${name}`,
  });
  return done !== undefined;
}

export async function renameBranch(oldName: string, newName: string) {
  return (await run("Rename branch", (r) => git.renameBranch(r, oldName, newName), { success: `Renamed to ${newName}` })) !== undefined;
}

export async function deleteBranch(name: string, alsoRemote: string | null) {
  const repo = repoPath();
  useRepo.getState().setBusy("Delete branch");
  try {
    try {
      await git.deleteBranch(repo, name, false, alsoRemote);
    } catch (e) {
      const err = toAppError(e);
      if (!err.message.includes("not fully merged")) throw err;
      const { ok } = await confirmAction({
        title: "Branch has unmerged commits",
        message: `“${name}” contains commits that are not merged into the current branch or its upstream. Deleting it will discard those commits. Delete anyway?`,
        confirmLabel: "Delete anyway",
        danger: true,
      });
      if (!ok) return false;
      await git.deleteBranch(repo, name, true, alsoRemote);
    }
    toast({ kind: "success", title: `Deleted branch ${name}` });
    return true;
  } catch (e) {
    reportError("Delete branch", e);
    return false;
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

export async function mergeBranch(branch: string, squash = false) {
  const repo = repoPath();
  const current = useRepo.getState().status?.branch ?? "HEAD";
  useRepo.getState().setBusy("Merge");
  try {
    await git.merge(repo, branch, squash, false);
    toast({ kind: "success", title: squash ? `Squashed ${branch} into ${current}` : `Merged ${branch} into ${current}`, message: squash ? "Review and commit the squashed changes." : undefined });
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "conflict") {
      toast({ kind: "warning", title: "Merge conflicts", message: `Resolve the conflicts in the Changes tab, then commit the merge.`, timeout: 10000 });
      useRepo.getState().setTab("changes");
    } else {
      reportError("Merge failed", err);
    }
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

export async function sequencer(action: "abort" | "continue" | "skip") {
  const kind = useRepo.getState().status?.operation.kind;
  if (action === "abort") {
    const { ok } = await confirmAction({
      title: `Abort ${kind === "cherryPick" ? "cherry-pick" : kind}`,
      message: "Aborting returns the repository to the state before the operation started. Any conflict resolutions you made will be lost.",
      confirmLabel: "Abort",
      danger: true,
    });
    if (!ok) return;
  }
  await run(`${action} ${kind}`, (r) => git.sequencer(r, action));
}

// ------------------------------------------------------------------ sync

function remoteOrPublish(): string | null {
  const remote = defaultRemote(useRepo.getState().info);
  if (!remote) {
    void import("@/components/dialogs/PublishRepositoryDialog").then(({ PublishRepositoryDialog }) => openDialog(PublishRepositoryDialog, {}));
    return null;
  }
  return remote;
}

export async function fetchRemote(remote?: string | null) {
  const repo = repoPath();
  const target = remote ?? defaultRemote(useRepo.getState().info);
  if (!target) return;
  useRepo.getState().setBusy("Fetch");
  try {
    await withProgress(`Fetching ${target}`, (opId) => git.fetch(repo, target, opId));
    useRepo.getState().markFetched();
  } catch (e) {
    reportError(`Fetch ${target} failed`, e);
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

async function askPullStrategy(): Promise<PullStrategy | null> {
  return chooseAction<PullStrategy>({
    title: "Branches have diverged",
    message:
      "Your branch and its upstream both have new commits. Choose how to combine them. Merging keeps both histories with a merge commit; rebasing replays your commits on top of the remote ones.",
    stacked: true,
    choices: [
      { value: "merge", label: "Merge", description: "Create a merge commit combining both histories.", primary: true },
      { value: "rebase", label: "Rebase", description: "Replay your local commits on top of the remote branch." },
    ],
  });
}

export async function pull(strategy: PullStrategy = "default") {
  const repo = repoPath();
  const { status } = useRepo.getState();
  const upstream = status?.upstream;
  const remote = upstream ? upstream.split("/")[0] : remoteOrPublish();
  if (!remote) return;
  useRepo.getState().setBusy("Pull");
  try {
    await withProgress(`Pulling ${remote}`, (opId) => git.pull(repo, remote, null, strategy, opId));
    useRepo.getState().markFetched();
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "divergent" && strategy === "default") {
      useRepo.getState().setBusy(null);
      const chosen = await askPullStrategy();
      if (chosen) await pull(chosen);
      return;
    }
    if (err.kind === "conflict") {
      toast({ kind: "warning", title: "Pull resulted in conflicts", message: "Resolve them in the Changes tab.", timeout: 10000 });
      useRepo.getState().setTab("changes");
    } else if (err.kind === "localChangesOverwritten") {
      toast({
        kind: "error",
        title: "Pull failed",
        message: err.message,
        actions: [{ label: "Stash changes", run: () => void stashAll().then(() => pull(strategy)) }],
      });
    } else if (err.kind === "noUpstream") {
      toast({ kind: "error", title: "Pull failed", message: "This branch is not tracking a remote branch. Publish it first." });
    } else {
      reportError("Pull failed", err);
    }
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

export async function push(force = false) {
  const repo = repoPath();
  const { status } = useRepo.getState();
  const branch = status?.branch;
  if (!branch) {
    toast({ kind: "error", title: "Cannot push", message: "You are not on a branch (detached HEAD). Create a branch first." });
    return;
  }
  const upstream = status?.upstream;
  const remote = upstream ? upstream.split("/")[0] : remoteOrPublish();
  if (!remote) return;
  if (force) {
    const prefs = useApp.getState().preferences;
    if (prefs?.confirmForcePush !== false) {
      const { ok } = await confirmAction({
        title: "Force push",
        message: `Force pushing rewrites the history of ${remote}/${branch}. Anyone who has already pulled it will have to fix their history. Gitvora uses --force-with-lease, which refuses to overwrite commits you haven't fetched. Continue?`,
        confirmLabel: "Force push",
        danger: true,
      });
      if (!ok) return;
    }
  }
  useRepo.getState().setBusy(upstream ? "Push" : "Publish branch");
  try {
    await withProgress(upstream ? `Pushing to ${remote}` : `Publishing ${branch}`, (opId) =>
      git.push(repo, remote, branch, !upstream, force ? "withLease" : "none", opId),
    );
    toast({ kind: "success", title: upstream ? `Pushed to ${remote}/${branch}` : `Published ${branch} to ${remote}` });
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "nonFastForward") {
      useRepo.getState().setBusy(null);
      await handleRejectedPush(err, force);
      return;
    }
    reportError(force ? "Force push failed" : "Push failed", err);
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

async function handleRejectedPush(err: AppError, wasForce: boolean) {
  const choice = await chooseAction<"pull" | "fetch" | "force">({
    title: wasForce ? "Force push rejected" : "Newer commits on remote",
    message: wasForce
      ? "The remote has commits you haven't fetched yet, so the force push was refused to protect them. Fetch first, review the incoming commits and try again."
      : "The remote branch contains commits that you do not have locally. Pull them before pushing your changes.",
    stacked: true,
    choices: wasForce
      ? [{ value: "fetch", label: "Fetch", description: "Download the remote commits without changing your branch.", primary: true }]
      : [
          { value: "pull", label: "Pull", description: "Fetch and integrate the remote commits, then push again.", primary: true },
          { value: "fetch", label: "Fetch only", description: "Download the remote commits so you can review them first." },
          { value: "force", label: "Force push…", description: "Overwrite the remote branch with your local history.", danger: true },
        ],
  });
  void err;
  if (choice === "pull") await pull();
  else if (choice === "fetch") await fetchRemote();
  else if (choice === "force") await push(true);
}

/** Primary toolbar sync action. */
export async function syncPrimary() {
  const { status, info } = useRepo.getState();
  if (!info) return;
  if (info.remotes.length === 0) {
    remoteOrPublish();
    return;
  }
  if (status?.branch && !status.upstream) return push();
  if ((status?.behind ?? 0) > 0) return pull();
  if ((status?.ahead ?? 0) > 0) return push();
  return fetchRemote();
}

// ------------------------------------------------------------------ stash

export async function stashAll(message?: string) {
  const branch = useRepo.getState().status?.branch ?? "detached";
  await run("Stash changes", (r) => git.stashPush(r, message || `${AUTOSTASH_PREFIX}${branch}`), { success: "Changes stashed" });
}

export async function applyStash(index: number, pop: boolean) {
  const done = await run(pop ? "Restore stash" : "Apply stash", (r) => git.stashApply(r, index, pop), {
    success: pop ? "Stashed changes restored" : "Stash applied",
  });
  if (done !== undefined) useRepo.getState().selectStash(null);
}

export async function dropStash(index: number) {
  const { ok } = await confirmAction({
    title: "Discard stash",
    message: "Are you sure you want to discard these stashed changes? This cannot be undone from Gitvora.",
    confirmLabel: "Discard",
    danger: true,
  });
  if (!ok) return;
  await run("Discard stash", (r) => git.stashDrop(r, index));
  useRepo.getState().selectStash(null);
}

// ------------------------------------------------------------------ history

export async function revertCommit(sha: string, summary: string) {
  const { ok } = await confirmAction({
    title: "Revert commit",
    message: `Create a new commit that undoes the changes made in “${summary}”?`,
    confirmLabel: "Revert",
  });
  if (!ok) return;
  const repo = repoPath();
  useRepo.getState().setBusy("Revert");
  try {
    await git.revert(repo, sha);
    toast({ kind: "success", title: "Commit reverted" });
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "conflict") toast({ kind: "warning", title: "Revert has conflicts", message: "Resolve them in the Changes tab." });
    else reportError("Revert failed", err);
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

export async function cherryPick(shas: string[]) {
  const repo = repoPath();
  const branch = useRepo.getState().status?.branch ?? "HEAD";
  useRepo.getState().setBusy("Cherry-pick");
  try {
    await git.cherryPick(repo, shas);
    toast({ kind: "success", title: `Cherry-picked ${shas.length} commit${shas.length > 1 ? "s" : ""} onto ${branch}` });
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "conflict") {
      toast({ kind: "warning", title: "Cherry-pick has conflicts", message: "Resolve them in the Changes tab, then continue." });
      useRepo.getState().setTab("changes");
    } else reportError("Cherry-pick failed", err);
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

export async function checkoutCommit(sha: string, shortSha: string) {
  if (await hasUncommittedChanges()) {
    toast({ kind: "warning", title: "Uncommitted changes", message: "Commit or stash your changes before checking out a commit." });
    return;
  }
  const { ok } = await confirmAction({
    title: "Check out commit",
    message: `Check out ${shortSha}? You will be in “detached HEAD” state: new commits won't belong to any branch unless you create one.`,
    confirmLabel: "Check out",
  });
  if (!ok) return;
  await run("Check out commit", (r) => git.checkoutCommit(r, sha), { success: `Checked out ${shortSha}` });
}

export async function resetToCommit(sha: string, shortSha: string) {
  const choice = await chooseAction<"soft" | "mixed">({
    title: "Reset to commit",
    message: `Move the current branch to ${shortSha}. Commits after it are removed from the branch, but their changes are kept in your working directory — nothing is lost.`,
    stacked: true,
    choices: [
      { value: "soft", label: "Keep changes staged (soft)", primary: true },
      { value: "mixed", label: "Keep changes unstaged (mixed)" },
    ],
  });
  if (!choice) return;
  await run("Reset", (r) => git.reset(r, sha, choice), { success: `Reset to ${shortSha}` });
}

export async function copyText(text: string, what = "Copied to clipboard") {
  try {
    await navigator.clipboard.writeText(text);
    toast({ kind: "success", title: what, timeout: 1800 });
  } catch {
    toast({ kind: "error", title: "Could not copy to the clipboard" });
  }
}

// ------------------------------------------------------------------ conflicts

export async function markResolved(paths: string[]) {
  await run("Mark as resolved", (r) => git.markResolved(r, paths));
}

export async function takeConflictSide(path: string, side: "ours" | "theirs") {
  await run(`Use ${side === "ours" ? "our" : "their"} version`, (r) => git.checkoutConflictSide(r, path, side));
}

export async function openMergeTool(path: string) {
  toast({ kind: "info", title: "Opening merge tool…", message: path, timeout: 2500 });
  await run("Merge tool", (r) => git.openMergetool(r, path));
}

// ------------------------------------------------------------------ repositories & desktop

export async function openInEditor(file?: string) {
  try {
    await system.openInEditor(repoPath(), file);
  } catch (e) {
    reportError("Open in editor", e);
  }
}

export async function showInFileManager(file?: string) {
  try {
    const repo = repoPath();
    if (file) await system.revealFile(repo, file);
    else await system.openFolder(repo);
  } catch (e) {
    reportError("Show in file manager", e);
  }
}

export async function openUrl(url: string) {
  try {
    await system.openUrl(url);
  } catch (e) {
    reportError("Open in browser", e);
  }
}

export async function removeRepository(path: string, name: string) {
  const prefs = useApp.getState().preferences;
  if (prefs?.confirmRemoveRepository !== false) {
    const { ok, dontAsk } = await confirmAction({
      title: "Remove repository",
      message: `Remove “${name}” from Gitvora? The repository files on disk are not deleted.`,
      confirmLabel: "Remove",
      dontAskLabel: "Do not show this message again",
    });
    if (!ok) return;
    if (dontAsk) void useApp.getState().savePreferences({ confirmRemoveRepository: false });
  }
  try {
    await useApp.getState().removeRepository(path);
  } catch (e) {
    reportError("Remove repository", e);
  }
}

export async function addRepositoryAtPath(path: string): Promise<boolean> {
  try {
    const entry = await repositories.add(path);
    useApp.getState().addRepository(entry);
    return true;
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "notRepository") {
      const { ok } = await confirmAction({
        title: "Not a Git repository",
        message: `${path} is not a Git repository. Would you like to create a repository here instead?`,
        confirmLabel: "Create repository",
      });
      if (ok) {
        try {
          const entry = await repositories.initExisting(path);
          useApp.getState().addRepository(entry);
          return true;
        } catch (e2) {
          reportError("Create repository", e2);
        }
      }
      return false;
    }
    reportError("Add repository", err);
    return false;
  }
}

// ------------------------------------------------------------------ rebase

export async function rebaseOnto(branch: string) {
  const repo = repoPath();
  const current = useRepo.getState().status?.branch ?? "HEAD";
  useRepo.getState().setBusy("Rebase");
  try {
    await git.rebaseOnto(repo, branch);
    toast({ kind: "success", title: `Rebased ${current} onto ${branch}` });
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "conflict") {
      toast({ kind: "warning", title: "Rebase has conflicts", message: "Resolve them in the Changes tab, then continue the rebase.", timeout: 10000 });
      useRepo.getState().setTab("changes");
    } else reportError("Rebase failed", err);
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}

/** Apply an interactive rebase plan (oldest commit first). */
export async function rewriteHistory(items: TodoItem[]): Promise<boolean> {
  const repo = repoPath();
  useRepo.getState().setBusy("Rewrite history");
  try {
    await git.rebaseInteractive(repo, items);
    toast({ kind: "success", title: "History updated" });
    return true;
  } catch (e) {
    const err = toAppError(e);
    if (err.kind === "conflict") {
      toast({ kind: "warning", title: "Conflicts while rewriting history", message: "Resolve them in the Changes tab, then continue or abort the rebase.", timeout: 10000 });
      useRepo.getState().setTab("changes");
      return true;
    }
    reportError("Rewrite history failed", err);
    return false;
  } finally {
    useRepo.getState().setBusy(null);
    await useRepo.getState().refreshAll();
  }
}
