// Keyboard shortcut definitions. Users can override accelerators in Settings.

export interface ShortcutDef {
  id: string;
  label: string;
  defaultKeys: string;
  group: string;
}

export const SHORTCUTS: ShortcutDef[] = [
  { id: "repository.refresh", label: "Refresh repository", defaultKeys: "Mod+R", group: "Repository" },
  { id: "repository.switch", label: "Switch repository", defaultKeys: "Mod+T", group: "Repository" },
  { id: "repository.add", label: "Add local repository", defaultKeys: "Mod+O", group: "Repository" },
  { id: "repository.clone", label: "Clone repository", defaultKeys: "Mod+Shift+O", group: "Repository" },
  { id: "repository.new", label: "New repository", defaultKeys: "Mod+N", group: "Repository" },
  { id: "repository.openEditor", label: "Open in external editor", defaultKeys: "Mod+Shift+A", group: "Repository" },
  { id: "repository.openFolder", label: "Show in file manager", defaultKeys: "Mod+Shift+F", group: "Repository" },
  { id: "repository.openRemote", label: "View on remote host", defaultKeys: "Mod+Shift+G", group: "Repository" },
  { id: "repository.fetch", label: "Fetch", defaultKeys: "Mod+Shift+T", group: "Repository" },
  { id: "repository.push", label: "Push", defaultKeys: "Mod+P", group: "Repository" },
  { id: "repository.pull", label: "Pull", defaultKeys: "Mod+Shift+P", group: "Repository" },
  { id: "branch.switch", label: "Switch branch", defaultKeys: "Mod+B", group: "Branch" },
  { id: "branch.new", label: "New branch", defaultKeys: "Mod+Shift+N", group: "Branch" },
  { id: "branch.rename", label: "Rename branch", defaultKeys: "Mod+Shift+R", group: "Branch" },
  { id: "branch.delete", label: "Delete branch", defaultKeys: "Mod+Shift+D", group: "Branch" },
  { id: "branch.merge", label: "Merge into current branch", defaultKeys: "Mod+Shift+M", group: "Branch" },
  { id: "branch.rebase", label: "Rebase current branch", defaultKeys: "Mod+Shift+E", group: "Branch" },
  { id: "branch.compare", label: "Compare branches", defaultKeys: "Mod+Shift+B", group: "Branch" },
  { id: "branch.pullRequest", label: "Create pull request", defaultKeys: "Mod+Alt+R", group: "Branch" },
  { id: "changes.commit", label: "Commit staged changes", defaultKeys: "Mod+Enter", group: "Changes" },
  { id: "changes.stageAll", label: "Stage all changes", defaultKeys: "Mod+Shift+S", group: "Changes" },
  { id: "changes.unstageAll", label: "Unstage all changes", defaultKeys: "Mod+Shift+U", group: "Changes" },
  { id: "changes.stash", label: "Stash all changes", defaultKeys: "Mod+Shift+H", group: "Changes" },
  { id: "changes.discardAll", label: "Discard all changes", defaultKeys: "Mod+Shift+Backspace", group: "Changes" },
  { id: "view.changes", label: "Show changes", defaultKeys: "Mod+1", group: "View" },
  { id: "view.history", label: "Show history", defaultKeys: "Mod+2", group: "View" },
  { id: "view.repositories", label: "Repository list", defaultKeys: "Mod+Shift+L", group: "View" },
  { id: "view.toggleDiffMode", label: "Toggle split / unified diff", defaultKeys: "Mod+Shift+V", group: "View" },
  { id: "app.settings", label: "Settings", defaultKeys: "Mod+,", group: "Application" },
  { id: "app.shortcuts", label: "Keyboard shortcuts", defaultKeys: "Mod+/", group: "Application" },
  { id: "app.zoomIn", label: "Zoom in", defaultKeys: "Mod+=", group: "Application" },
  { id: "app.zoomOut", label: "Zoom out", defaultKeys: "Mod+-", group: "Application" },
  { id: "app.zoomReset", label: "Reset zoom", defaultKeys: "Mod+0", group: "Application" },
];

/** Normalise a KeyboardEvent to an accelerator string like "Mod+Shift+P". */
export function eventToAccelerator(e: KeyboardEvent): string | null {
  const key = e.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let k = key;
  if (k === " ") k = "Space";
  else if (k === "+") k = "=";
  else if (k.length === 1) k = k.toUpperCase();
  // With Shift, punctuation keys produce shifted characters; use the code instead.
  if (e.shiftKey && e.code.startsWith("Digit")) k = e.code.slice(5);
  if (e.code === "Slash") k = "/";
  if (e.code === "Comma") k = ",";
  if (e.code === "Equal") k = "=";
  if (e.code === "Minus") k = "-";
  parts.push(k);
  return parts.join("+");
}

export function resolveShortcut(id: string, overrides: Record<string, string>): string {
  return overrides[id] ?? SHORTCUTS.find((s) => s.id === id)?.defaultKeys ?? "";
}

/** Human display: "Ctrl+Shift+P". */
export function displayAccelerator(acc: string): string {
  return acc
    .split("+")
    .map((p) => (p === "Mod" ? "Ctrl" : p === "Enter" ? "↵" : p === "Backspace" ? "⌫" : p))
    .join("+");
}
