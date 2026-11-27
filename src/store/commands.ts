// Central command registry used by the application menu and keyboard shortcuts.
import * as actions from "./actions";
import { useApp } from "./app";
import { useRepo } from "./repo";
import { openDialog, useUi } from "./ui";
import { pickFolder } from "@/services/filesystem";
import type { ComponentType } from "react";

const lazyDialog =
  <K extends string>(loader: () => Promise<Record<K, ComponentType<any>>>, name: K, props: Record<string, unknown> = {}) =>
  async () => {
    const mod = await loader();
    openDialog(mod[name], props);
  };

export const openClone = (url?: string) => lazyDialog(() => import("@/components/dialogs/CloneRepositoryDialog"), "CloneRepositoryDialog", { initialUrl: url })();
export const openCreateRepo = lazyDialog(() => import("@/components/dialogs/CreateRepositoryDialog"), "CreateRepositoryDialog");
export const openAddRepo = lazyDialog(() => import("@/components/dialogs/AddRepositoryDialog"), "AddRepositoryDialog");
export const openCreateBranch = (startPoint?: { sha: string; label: string }) =>
  lazyDialog(() => import("@/components/branches/BranchDialogs"), "CreateBranchDialog", { startPoint })();
export const openRenameBranch = (name?: string) =>
  lazyDialog(() => import("@/components/branches/BranchDialogs"), "RenameBranchDialog", { name })();
export const openDeleteBranch = (name?: string) =>
  lazyDialog(() => import("@/components/branches/BranchDialogs"), "DeleteBranchDialog", { name })();
export const openMerge = (squash = false) => lazyDialog(() => import("@/components/branches/MergeDialog"), "MergeDialog", { squash })();
export const openRebase = () => lazyDialog(() => import("@/components/branches/MergeDialog"), "MergeDialog", { mode: "rebase" })();
export const openInteractiveRebase = (fromSha: string, preset?: { sha: string; action: string }) =>
  lazyDialog(() => import("@/components/history/InteractiveRebaseDialog"), "InteractiveRebaseDialog", { fromSha, preset })();
export const openPullRequest = () => lazyDialog(() => import("@/components/dialogs/PullRequestDialogs"), "CreatePullRequestDialog")();
export const openPublish = lazyDialog(() => import("@/components/dialogs/PublishRepositoryDialog"), "PublishRepositoryDialog");
export const openRepoSettings = (tab?: string) =>
  lazyDialog(() => import("@/components/repository/RepositorySettingsDialog"), "RepositorySettingsDialog", { initialTab: tab })();
export const openTags = lazyDialog(() => import("@/components/repository/TagsDialog"), "TagsDialog");
export const openCreateTag = (target: string, label: string) =>
  lazyDialog(() => import("@/components/repository/TagsDialog"), "CreateTagDialog", { target, label })();
export const openWorktrees = lazyDialog(() => import("@/components/repository/WorktreesDialog"), "WorktreesDialog");
export const openSignIn = (enterprise = false) => lazyDialog(() => import("@/components/dialogs/SignInDialog"), "SignInDialog", { enterprise })();
export const openAbout = lazyDialog(() => import("@/components/dialogs/AboutDialog"), "AboutDialog");
export const openShortcuts = lazyDialog(() => import("@/components/dialogs/ShortcutsDialog"), "ShortcutsDialog");
export const openStash = lazyDialog(() => import("@/components/changes/StashDialog"), "StashDialog");

function hasRepo(): boolean {
  return !!useRepo.getState().path && !!useRepo.getState().status;
}

function remoteWebUrl(): string | null {
  const info = useRepo.getState().info;
  const remote = info?.remotes.find((r) => r.name === "origin") ?? info?.remotes[0];
  return remote?.hosted?.webUrl ?? null;
}

export function zoom(delta: number | null) {
  const prefs = useApp.getState().preferences;
  if (!prefs) return;
  const next = delta === null ? 1 : Math.round(Math.min(1.5, Math.max(0.8, prefs.uiScale + delta)) * 10) / 10;
  void useApp.getState().savePreferences({ uiScale: next });
}

export interface CommandDef {
  run: () => void | Promise<void>;
  enabled?: () => boolean;
}

export const COMMANDS: Record<string, CommandDef> = {
  "repository.refresh": { run: () => useRepo.getState().refreshAll(), enabled: hasRepo },
  "repository.switch": { run: () => useUi.getState().setFoldout("repository") },
  "view.repositories": { run: () => useUi.getState().setFoldout("repository") },
  "repository.add": { run: openAddRepo },
  "repository.clone": { run: () => openClone() },
  "repository.new": { run: openCreateRepo },
  "repository.openEditor": { run: () => actions.openInEditor(), enabled: hasRepo },
  "repository.openFolder": { run: () => actions.showInFileManager(), enabled: hasRepo },
  "repository.openRemote": {
    run: () => {
      const url = remoteWebUrl();
      if (url) void actions.openUrl(url);
    },
    enabled: () => hasRepo() && !!remoteWebUrl(),
  },
  "repository.fetch": { run: () => actions.fetchRemote(), enabled: () => hasRepo() && (useRepo.getState().info?.remotes.length ?? 0) > 0 },
  "repository.push": { run: () => actions.push(), enabled: () => hasRepo() && !!useRepo.getState().status?.branch },
  "repository.pull": { run: () => actions.pull(), enabled: () => hasRepo() && !!useRepo.getState().status?.upstream },
  "branch.switch": { run: () => useUi.getState().setFoldout("branch"), enabled: hasRepo },
  "branch.new": { run: () => openCreateBranch(), enabled: hasRepo },
  "branch.rename": { run: () => openRenameBranch(), enabled: () => hasRepo() && !!useRepo.getState().status?.branch },
  "branch.delete": { run: () => openDeleteBranch(), enabled: () => hasRepo() && !!useRepo.getState().status?.branch },
  "branch.merge": { run: () => openMerge(), enabled: () => hasRepo() && !!useRepo.getState().status?.branch },
  "branch.compare": {
    run: () => {
      useRepo.getState().setTab("history");
      window.dispatchEvent(new CustomEvent("gitvora:focus-compare"));
    },
    enabled: hasRepo,
  },
  "branch.rebase": { run: () => openRebase(), enabled: () => hasRepo() && !!useRepo.getState().status?.branch },
  "branch.pullRequest": { run: () => openPullRequest(), enabled: () => hasRepo() && !!useRepo.getState().status?.branch },
  "changes.commit": { run: () => void window.dispatchEvent(new CustomEvent("gitvora:commit")), enabled: hasRepo },
  "changes.stageAll": { run: () => actions.stageAll(), enabled: hasRepo },
  "changes.unstageAll": { run: () => actions.unstageAll(), enabled: hasRepo },
  "changes.stash": { run: () => actions.stashAll(), enabled: () => hasRepo() && (useRepo.getState().status?.files.length ?? 0) > 0 },
  "changes.discardAll": {
    run: () => actions.discard(useRepo.getState().status?.files ?? [], true),
    enabled: () => hasRepo() && (useRepo.getState().status?.files.length ?? 0) > 0,
  },
  "view.changes": { run: () => switchTab("changes"), enabled: hasRepo },
  "view.history": { run: () => switchTab("history"), enabled: hasRepo },
  "view.toggleDiffMode": {
    run: () => {
      const p = useApp.getState().preferences;
      if (p) void useApp.getState().savePreferences({ diffView: p.diffView === "split" ? "unified" : "split" });
    },
  },
  "app.settings": { run: () => useUi.getState().openSettings() },
  "app.shortcuts": { run: openShortcuts },
  "app.zoomIn": { run: () => zoom(0.1) },
  "app.zoomOut": { run: () => zoom(-0.1) },
  "app.zoomReset": { run: () => zoom(null) },
};

export function switchTab(tab: "changes" | "history") {
  const path = useRepo.getState().path;
  useRepo.getState().setTab(tab);
  if (path) useApp.getState().setLastTab(path, tab);
}

export function runCommand(id: string) {
  const cmd = COMMANDS[id];
  if (!cmd) return;
  if (cmd.enabled && !cmd.enabled()) return;
  void cmd.run();
}

export async function addRepositoryViaPicker() {
  const path = await pickFolder("Add local repository");
  if (path) await actions.addRepositoryAtPath(path);
}
