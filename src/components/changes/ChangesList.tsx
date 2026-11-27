import { useEffect, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Archive, ChevronRight } from "lucide-react";
import clsx from "clsx";
import { useRepo } from "@/store/repo";
import { useUi } from "@/store/ui";
import * as actions from "@/store/actions";
import { Checkbox } from "@/components/common/Checkbox";
import { FileStatusIcon, statusLabel } from "@/components/common/FileStatusIcon";
import { showContextMenu, type MenuItem } from "@/components/common/ContextMenu";
import { dirname, basename, extension } from "@/utils/path";
import { system } from "@/services/filesystem";
import type { FileChange } from "@/types";

const ROW = 29;

function PathLabel({ path, oldPath }: { path: string; oldPath?: string | null }) {
  const dir = dirname(path);
  return (
    <span className="min-w-0 flex-1 truncate" title={oldPath ? `${oldPath} → ${path}` : path}>
      {oldPath && <span className="muted-on-select text-fg-muted">{basename(oldPath)} → </span>}
      {dir && <span className="muted-on-select text-fg-muted">{dir}/</span>}
      <span>{basename(path)}</span>
    </span>
  );
}

export function ChangesList() {
  const status = useRepo((s) => s.status);
  const selected = useRepo((s) => s.selectedPaths);
  const anchor = useRepo((s) => s.anchorPath);
  const select = useRepo((s) => s.selectPaths);
  const stashes = useRepo((s) => s.stashes);
  const selectedStash = useRepo((s) => s.selectedStash);
  const selectStash = useRepo((s) => s.selectStash);
  const busy = useRepo((s) => s.busy);
  const repo = useRepo((s) => s.path);
  const focused = useUi((s) => s.listFocused === "changes");
  const setFocused = useUi((s) => s.setListFocused);
  const scrollRef = useRef<HTMLDivElement>(null);

  const files = useMemo(() => status?.files ?? [], [status]);

  // Like GitHub Desktop, show the first file's diff when nothing is selected.
  useEffect(() => {
    if (selected.length === 0 && files.length > 0 && selectedStash === null) select([files[0].path], files[0].path);
  }, [files, selected.length, selectedStash, select]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const virtualizer = useVirtualizer({ count: files.length, getScrollElement: () => scrollRef.current, estimateSize: () => ROW, overscan: 20 });

  const stagedCount = files.filter((f) => f.staged && !f.unstaged).length;
  const partial = files.some((f) => f.staged);
  const allStaged = files.length > 0 && stagedCount === files.length;

  const clickRow = (e: React.MouseEvent, f: FileChange, index: number) => {
    if (e.shiftKey && anchor) {
      const a = files.findIndex((x) => x.path === anchor);
      const [lo, hi] = a < index ? [a, index] : [index, a];
      select(files.slice(lo, hi + 1).map((x) => x.path), anchor);
    } else if (e.ctrlKey || e.metaKey) {
      select(selectedSet.has(f.path) ? selected.filter((p) => p !== f.path) : [...selected, f.path], f.path);
    } else {
      select([f.path], f.path);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (files.length === 0) return;
    const cur = files.findIndex((f) => f.path === (anchor ?? selected[0]));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(0, Math.min(files.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1)));
      const p = files[next].path;
      if (e.shiftKey && anchor) {
        const a = files.findIndex((x) => x.path === anchor);
        const [lo, hi] = a < next ? [a, next] : [next, a];
        select(files.slice(lo, hi + 1).map((x) => x.path), anchor);
      } else {
        select([p], p);
      }
      virtualizer.scrollToIndex(next, { align: "auto" });
    } else if (e.key === " " && selected.length > 0) {
      e.preventDefault();
      const sel = files.filter((f) => selectedSet.has(f.path));
      const allSelStaged = sel.every((f) => f.staged && !f.unstaged);
      void (allSelStaged ? actions.unstage(sel.map((f) => f.path)) : actions.stage(sel.map((f) => f.path)));
    } else if ((e.key === "Delete" || e.key === "Backspace") && selected.length > 0) {
      e.preventDefault();
      void actions.discard(files.filter((f) => selectedSet.has(f.path)));
    } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      select(files.map((f) => f.path), files[0].path);
    }
  };

  const contextMenu = (e: React.MouseEvent, f: FileChange) => {
    const targets = selectedSet.has(f.path) ? files.filter((x) => selectedSet.has(x.path)) : [f];
    if (!selectedSet.has(f.path)) select([f.path], f.path);
    const many = targets.length > 1;
    const ext = extension(f.path);
    const conflicted = targets.filter((t) => t.kind === "conflicted");
    const items: MenuItem[] = [];
    if (conflicted.length > 0 && !many) {
      items.push(
        { label: "Open in merge tool", onClick: () => void actions.openMergeTool(f.path) },
        { label: "Use my version (ours)", onClick: () => void actions.takeConflictSide(f.path, "ours") },
        { label: "Use their version (theirs)", onClick: () => void actions.takeConflictSide(f.path, "theirs") },
        { label: "Mark as resolved", onClick: () => void actions.markResolved([f.path]) },
        { separator: true },
      );
    }
    items.push(
      { label: many ? `Stage ${targets.length} files` : "Stage file", disabled: targets.every((t) => t.staged && !t.unstaged), onClick: () => void actions.stage(targets.map((t) => t.path)) },
      { label: many ? `Unstage ${targets.length} files` : "Unstage file", disabled: !targets.some((t) => t.staged), onClick: () => void actions.unstage(targets.map((t) => t.path)) },
      { label: many ? `Discard ${targets.length} selected changes…` : "Discard changes…", danger: true, onClick: () => void actions.discard(targets) },
      { label: "Stash selected changes", disabled: targets.some((t) => t.kind === "conflicted"), onClick: () => void actions.run("Stash", (r) => import("@/services/git").then(({ git }) => git.stashPush(r, undefined, targets.map((t) => t.path)))) },
      { separator: true },
      { label: "Ignore file (add to .gitignore)", hidden: many || f.kind !== "untracked", onClick: () => void actions.ignorePath(f.path) },
      { label: `Ignore all .${ext} files`, hidden: many || !ext || f.kind !== "untracked", onClick: () => void actions.ignorePath(`*.${ext}`) },
      { label: "Ignore folder", hidden: many || f.kind !== "untracked" || !dirname(f.path), onClick: () => void actions.ignorePath(`${dirname(f.path)}/`) },
      { separator: true, hidden: many || f.kind !== "untracked" },
      { label: "Copy file path", hidden: many, onClick: () => void actions.copyText(`${repo}/${f.path}`, "Path copied") },
      { label: "Copy relative file path", hidden: many, onClick: () => void actions.copyText(f.path, "Path copied") },
      { separator: true },
      { label: "Show in file manager", hidden: many || f.kind === "deleted", onClick: () => void actions.showInFileManager(f.path) },
      { label: "Open in external editor", hidden: many || f.kind === "deleted", onClick: () => void actions.openInEditor(f.path) },
      { label: "Open with default program", hidden: many || f.kind === "deleted", onClick: () => repo && void system.openFile(repo, f.path).catch((err) => actions.reportError("Open file", err)) },
    );
    showContextMenu(e, items);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[31px] flex-none items-center gap-2 border-b border-line px-3">
        <Checkbox
          checked={allStaged}
          indeterminate={!allStaged && partial}
          disabled={files.length === 0 || !!busy}
          title={allStaged ? "Unstage all changes" : "Stage all changes"}
          onChange={() => void (allStaged ? actions.unstageAll() : actions.stageAll())}
        />
        <span className="flex-1 truncate font-semibold">
          {files.length === 0 ? "No changed files" : `${files.length} changed file${files.length === 1 ? "" : "s"}`}
        </span>
        {files.length > 0 && (
          <span className="text-[11px] text-fg-muted" data-tooltip="Files staged for the next commit">
            {files.filter((f) => f.staged).length} staged
          </span>
        )}
      </div>
      <div
        ref={scrollRef}
        className={clsx("min-h-0 flex-1 overflow-y-auto", focused && "list-focused")}
        tabIndex={0}
        role="listbox"
        aria-label="Changed files"
        aria-multiselectable="true"
        onFocus={() => setFocused("changes")}
        onBlur={() => setFocused(null)}
        onKeyDown={onKeyDown}
      >
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((v) => {
            const f = files[v.index];
            const isSel = selectedSet.has(f.path);
            return (
              <div
                key={f.path}
                role="option"
                aria-selected={isSel}
                data-selected={isSel}
                className="list-row absolute left-0 right-0 gap-2 pl-3 pr-2"
                style={{ height: ROW, transform: `translateY(${v.start}px)` }}
                onClick={(e) => clickRow(e, f, v.index)}
                onContextMenu={(e) => contextMenu(e, f)}
                onDoubleClick={() => f.kind !== "deleted" && void actions.openInEditor(f.path)}
              >
                <Checkbox
                  checked={f.staged && !f.unstaged}
                  indeterminate={f.staged && f.unstaged}
                  disabled={!!busy}
                  title={f.staged && !f.unstaged ? "Unstage" : "Stage"}
                  onChange={() => void (f.staged && !f.unstaged ? actions.unstage([f.path]) : actions.stage([f.path]))}
                />
                <PathLabel path={f.path} oldPath={f.kind === "renamed" ? f.oldPath : null} />
                {f.submodule && <span className="muted-on-select flex-none text-[10px] text-fg-muted">submodule</span>}
                <span data-tooltip={statusLabel(f.kind) + (f.conflict ? ` (${f.conflict})` : "")}>
                  <FileStatusIcon kind={f.kind} />
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {stashes.length > 0 && (
        <button
          type="button"
          className={clsx("flex h-[29px] flex-none items-center gap-2 border-t border-line px-3 text-left hover:bg-hover", selectedStash !== null && "bg-selected")}
          onClick={() => selectStash(selectedStash === null ? 0 : null)}
          aria-pressed={selectedStash !== null}
        >
          <Archive size={14} className="text-fg-muted" />
          <span className="flex-1 font-semibold">Stashed changes</span>
          <span className="count-badge">{stashes.length}</span>
          <ChevronRight size={14} className="text-fg-muted" />
        </button>
      )}
    </div>
  );
}
