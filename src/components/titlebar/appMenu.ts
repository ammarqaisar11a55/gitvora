import { getCurrentWindow } from "@tauri-apps/api/window";
import type { MenuItem } from "@/components/common/ContextMenu";
import { COMMANDS, openAbout, openRepoSettings, openTags, openWorktrees, openStash, runCommand } from "@/store/commands";
import { useApp } from "@/store/app";
import { useRepo } from "@/store/repo";
import * as actions from "@/store/actions";
import { resolveShortcut } from "@/utils/shortcuts";

export interface AppMenu {
  label: string;
  items: MenuItem[];
}

function cmd(id: string, label: string): MenuItem {
  const overrides = useApp.getState().preferences?.shortcuts ?? {};
  const c = COMMANDS[id];
  return { label, shortcut: resolveShortcut(id, overrides), disabled: c?.enabled ? !c.enabled() : false, onClick: () => runCommand(id) };
}

const sep: MenuItem = { separator: true };

/** The File / Edit / View / Repository / Branch / Help menu model. */
export function buildAppMenu(): AppMenu[] {
  const repo = useRepo.getState();
  const hasRepo = !!repo.path && !!repo.status;
  const remotes = repo.info?.remotes ?? [];
  return [
    {
      label: "File",
      items: [
        cmd("repository.new", "New repository…"),
        cmd("repository.add", "Add local repository…"),
        cmd("repository.clone", "Clone repository…"),
        sep,
        cmd("app.settings", "Settings…"),
        sep,
        { label: "Exit", onClick: () => void getCurrentWindow().close() },
      ],
    },
    {
      label: "Edit",
      items: [
        { label: "Undo", shortcut: "Mod+Z", onClick: () => document.execCommand("undo") },
        { label: "Redo", shortcut: "Mod+Shift+Z", onClick: () => document.execCommand("redo") },
        sep,
        { label: "Cut", shortcut: "Mod+X", onClick: () => document.execCommand("cut") },
        { label: "Copy", shortcut: "Mod+C", onClick: () => document.execCommand("copy") },
        { label: "Paste", shortcut: "Mod+V", onClick: () => void navigator.clipboard.readText().then((t) => document.execCommand("insertText", false, t)) },
        { label: "Select all", shortcut: "Mod+A", onClick: () => document.execCommand("selectAll") },
      ],
    },
    {
      label: "View",
      items: [
        cmd("view.changes", "Show changes"),
        cmd("view.history", "Show history"),
        cmd("view.repositories", "Show repository list"),
        cmd("branch.switch", "Show branches list"),
        sep,
        cmd("view.toggleDiffMode", "Toggle split / unified diff"),
        sep,
        cmd("app.zoomIn", "Zoom in"),
        cmd("app.zoomOut", "Zoom out"),
        cmd("app.zoomReset", "Reset zoom"),
      ],
    },
    {
      label: "Repository",
      items: [
        cmd("repository.push", "Push"),
        cmd("repository.pull", "Pull"),
        cmd("repository.fetch", "Fetch"),
        { label: "Fetch all remotes", disabled: !hasRepo || remotes.length === 0, onClick: () => void actions.fetchRemote(null) },
        { label: "Force push…", disabled: !hasRepo || !repo.status?.upstream, onClick: () => void actions.push(true) },
        sep,
        cmd("repository.refresh", "Refresh"),
        cmd("changes.stash", "Stash all changes"),
        { label: "View stashes…", disabled: !hasRepo, onClick: () => void openStash() },
        sep,
        cmd("repository.openRemote", "View on remote host"),
        cmd("repository.openFolder", "Show in file manager"),
        cmd("repository.openEditor", "Open in external editor"),
        sep,
        { label: "Tags…", disabled: !hasRepo, onClick: () => void openTags() },
        { label: "Worktrees…", disabled: !hasRepo, onClick: () => void openWorktrees() },
        { label: "Remotes…", disabled: !hasRepo, onClick: () => void openRepoSettings("remotes") },
        { label: "Repository settings…", disabled: !hasRepo, onClick: () => void openRepoSettings() },
        sep,
        {
          label: "Remove from Gitvora…",
          disabled: !hasRepo,
          onClick: () => repo.path && void actions.removeRepository(repo.path, repo.path.split("/").pop() ?? repo.path),
        },
      ],
    },
    {
      label: "Branch",
      items: [
        cmd("branch.new", "New branch…"),
        cmd("branch.rename", "Rename…"),
        cmd("branch.delete", "Delete…"),
        sep,
        cmd("branch.compare", "Compare to branch"),
        cmd("branch.merge", "Merge into current branch…"),
        cmd("branch.rebase", "Rebase current branch…"),
        { label: "Squash and merge into current branch…", disabled: !hasRepo || !repo.status?.branch, onClick: () => void import("@/store/commands").then((m) => m.openMerge(true)) },
        sep,
        cmd("branch.pullRequest", "Create pull request"),
      ],
    },
    {
      label: "Help",
      items: [
        cmd("app.shortcuts", "Keyboard shortcuts"),
        { label: "Report an issue…", onClick: () => void actions.openUrl("https://github.com/ammarqaisar11a55/gitvora/issues/new") },
        { label: "Documentation", onClick: () => void actions.openUrl("https://github.com/ammarqaisar11a55/gitvora#readme") },
        { label: "Show logs", onClick: () => void import("@/services/filesystem").then((m) => m.system.openLogFolder()) },
        sep,
        { label: "About Gitvora", onClick: () => void openAbout() },
      ],
    },
  ];
}
