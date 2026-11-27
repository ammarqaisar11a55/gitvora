import { useMemo } from "react";
import { BookMarked, Check, ChevronDown, GitFork, Plus } from "lucide-react";
import { promptText } from "@/components/common/PromptDialog";
import { useApp } from "@/store/app";
import { useUi } from "@/store/ui";
import { FilterList, type FilterGroup } from "@/components/common/FilterList";
import { showContextMenu } from "@/components/common/ContextMenu";
import { openAddRepo, openClone, openCreateRepo } from "@/store/commands";
import * as actions from "@/store/actions";
import { system } from "@/services/filesystem";
import { tildify } from "@/utils/path";
import type { RepositoryEntry } from "@/types";
import { repositories } from "@/services/git";

export function RepositoryFoldout() {
  const repos = useApp((s) => s.repositories);
  const selected = useApp((s) => s.selectedRepository);
  const select = useApp((s) => s.selectRepository);
  const setFoldout = useUi((s) => s.setFoldout);

  const groups = useMemo<FilterGroup<RepositoryEntry>[]>(() => {
    const byRecent = [...repos].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    const recent = repos.length > 4 ? byRecent.slice(0, 3) : [];
    const recentPaths = new Set(recent.map((r) => r.path));
    const grouped = new Map<string, RepositoryEntry[]>();
    for (const r of [...repos].sort((a, b) => a.name.localeCompare(b.name))) {
      if (recentPaths.has(r.path)) continue;
      const key = r.group?.trim() || "Other";
      grouped.set(key, [...(grouped.get(key) ?? []), r]);
    }
    const named = [...grouped.entries()].filter(([k]) => k !== "Other").sort(([a], [b]) => a.localeCompare(b));
    return [
      { id: "recent", label: "Recent", items: recent },
      ...named.map(([k, items]) => ({ id: `g:${k}`, label: k, items })),
      { id: "other", label: named.length > 0 || recent.length > 0 ? "Other" : "", items: grouped.get("Other") ?? [] },
    ];
  }, [repos]);

  const open = (r: RepositoryEntry) => {
    setFoldout(null);
    if (r.path !== selected) void select(r.path);
  };

  const menu = (e: React.MouseEvent, r: RepositoryEntry) =>
    showContextMenu(e, [
      { label: "Open", onClick: () => open(r) },
      { label: "Show in file manager", onClick: () => void system.openFolder(r.path).catch((err) => actions.reportError("Show in file manager", err)) },
      { label: "Open in external editor", onClick: () => void system.openInEditor(r.path).catch((err) => actions.reportError("Open in editor", err)) },
      { label: "Copy path", onClick: () => void actions.copyText(r.path, "Path copied") },
      { separator: true },
      {
        label: "Change group…",
        onClick: () => {
          void promptText({ title: "Change group", label: "Group name", initial: r.group ?? "", hint: "Leave empty to remove the group.", allowEmpty: true }).then(
            (g) => {
              if (g !== null) void repositories.setGroup(r.path, g || null).then(() => useApp.getState().reload());
            },
          );
        },
      },
      { separator: true },
      { label: "Remove…", danger: true, onClick: () => void actions.removeRepository(r.path, r.name) },
    ]);

  return (
    <div
      className="pop-in absolute left-0 top-full z-30 flex h-[min(560px,calc(100vh-100px))] w-[365px] flex-col border-r border-line bg-bg shadow-2xl"
      style={{ boxShadow: "4px 8px 24px var(--c-shadow)" }}
    >
      <FilterList
        groups={groups}
        getKey={(r) => r.path}
        getText={(r) => `${r.name} ${r.path}`}
        selectedKey={selected}
        placeholder="Filter repositories"
        emptyText={repos.length === 0 ? "You haven't added any repositories yet." : "No repositories match your filter."}
        onSelect={open}
        onContextMenu={menu}
        filterExtra={
          <AddMenuButton
            onAdd={() => {
              setFoldout(null);
              void openAddRepo();
            }}
          />
        }
        renderItem={(r, isSelected) => (
          <div className="flex min-w-0 flex-1 items-center gap-2 py-1">
            {r.group ? <GitFork size={14} className="flex-none opacity-70" /> : <BookMarked size={14} className="flex-none opacity-70" />}
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{r.name}</div>
              <div className="muted-on-select truncate text-[11px] text-fg-muted">{tildify(r.path)}</div>
            </div>
            {isSelected && <Check size={14} className="flex-none" />}
          </div>
        )}
      />
    </div>
  );
}

function AddMenuButton({ onAdd }: { onAdd: () => void }) {
  const setFoldout = useUi((s) => s.setFoldout);
  return (
    <button
      type="button"
      className="btn flex-none"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        showContextMenu({ clientX: r.left, clientY: r.bottom + 2, preventDefault() {}, stopPropagation() {} } as unknown as React.MouseEvent, [
          { label: "Clone repository…", shortcut: "Mod+Shift+O", onClick: () => (setFoldout(null), void openClone()) },
          { label: "Create new repository…", shortcut: "Mod+N", onClick: () => (setFoldout(null), void openCreateRepo()) },
          { label: "Add existing repository…", shortcut: "Mod+O", onClick: onAdd },
        ]);
      }}
    >
      <Plus size={13} /> Add <ChevronDown size={12} />
    </button>
  );
}

