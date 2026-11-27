import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FileWarning } from "lucide-react";
import clsx from "clsx";
import type { DiffLine, FileDiff } from "@/types";
import { highlightLines, escapeHtml } from "@/utils/highlight";
import type { Range } from "@/utils/wordDiff";
import { buildSplitRows, buildUnifiedRows, hunkLineKeys, lineKey, type SplitRow, type UnifiedRow } from "./diffModel";
import { EmptyState } from "@/components/common/EmptyState";

const ROW = 20;
/** Skip syntax highlighting for very large diffs to keep rendering fast. */
const HIGHLIGHT_LIMIT = 8000;

export interface DiffViewerHandle {
  nextHunk: () => void;
  prevHunk: () => void;
}

/** Line selection for partial staging (keys from `lineKey`). */
export interface LineSelection {
  selected: Set<string>;
  onChange: (keys: string[], select: boolean) => void;
}

interface DiffViewerProps {
  diff: FileDiff;
  path: string;
  mode: "unified" | "split";
  wrap?: boolean;
  tabSize?: number;
  selection?: LineSelection;
}

function renderCode(content: string, html: string | undefined, range: Range | null | undefined, kind: "add" | "del" | null) {
  if (range && kind) {
    const cls = kind === "add" ? "diff-inner-add" : "diff-inner-del";
    const before = escapeHtml(content.slice(0, range.start));
    const mid = escapeHtml(content.slice(range.start, range.end));
    const after = escapeHtml(content.slice(range.end));
    return { __html: `${before}<span class="${cls}">${mid}</span>${after}` };
  }
  return { __html: html ?? escapeHtml(content) };
}

/** Highlighted HTML per DiffLine (computed once per diff). */
function useHighlighted(diff: FileDiff, path: string): Map<DiffLine, string> {
  return useMemo(() => {
    const map = new Map<DiffLine, string>();
    const all = diff.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "noNewline"));
    if (all.length > HIGHLIGHT_LIMIT) return map;
    const html = highlightLines(
      all.map((l) => l.content),
      path,
    );
    all.forEach((l, i) => map.set(l, html[i]));
    return map;
  }, [diff, path]);
}

/** Drag-to-select over the gutter: mousedown decides select vs. deselect. */
function useGutterDrag(selection?: LineSelection) {
  const drag = useRef<{ select: boolean } | null>(null);
  useEffect(() => {
    const up = () => (drag.current = null);
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);
  return {
    down: (key: string) => (e: React.MouseEvent) => {
      if (!selection || e.button !== 0) return;
      e.preventDefault();
      const select = !selection.selected.has(key);
      drag.current = { select };
      selection.onChange([key], select);
    },
    enter: (key: string) => () => {
      if (selection && drag.current && selection.selected.has(key) !== drag.current.select) selection.onChange([key], drag.current.select);
    },
  };
}

export const DiffViewer = forwardRef<DiffViewerHandle, DiffViewerProps>(function DiffViewer(
  { diff, path, mode, wrap: wrapPref, tabSize = 4, selection },
  ref,
) {
  // Split view wraps long lines so both columns stay aligned and scroll together.
  const wrap = wrapPref || mode === "split";
  const scrollRef = useRef<HTMLDivElement>(null);
  const highlighted = useHighlighted(diff, path);
  const unified = useMemo(() => (mode === "unified" ? buildUnifiedRows(diff) : []), [diff, mode]);
  const split = useMemo(() => (mode === "split" ? buildSplitRows(diff) : []), [diff, mode]);
  const rows: (UnifiedRow | SplitRow)[] = mode === "unified" ? unified : split;
  const drag = useGutterDrag(selection);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW,
    overscan: 30,
    measureElement: wrap ? (el) => el.getBoundingClientRect().height : undefined,
  });

  const hunkRows = useMemo(() => rows.map((r, i) => (r.type === "hunk" ? i : -1)).filter((i) => i >= 0), [rows]);

  useImperativeHandle(ref, () => ({
    nextHunk: () => {
      const top = scrollRef.current?.scrollTop ?? 0;
      const current = Math.floor(top / ROW);
      const next = hunkRows.find((i) => i > current + 1);
      if (next !== undefined) virtualizer.scrollToIndex(next, { align: "start" });
    },
    prevHunk: () => {
      const top = scrollRef.current?.scrollTop ?? 0;
      const current = Math.floor(top / ROW);
      const prev = [...hunkRows].reverse().find((i) => i < current - 1);
      virtualizer.scrollToIndex(prev ?? 0, { align: "start" });
    },
  }));

  if (diff.hunks.length === 0) {
    return <EmptyState title="No content changes">This file has no textual changes{diff.oldMode && diff.newMode ? " (mode changed)" : ""}.</EmptyState>;
  }

  const toggleHunk = (hunk: number) => {
    if (!selection) return;
    const keys = hunkLineKeys(diff, hunk);
    const all = keys.every((k) => selection.selected.has(k));
    selection.onChange(keys, !all);
  };

  return (
    <div
      ref={scrollRef}
      className={clsx("diff selectable h-full overflow-auto bg-bg", wrap && "diff-wrap", selection && "diff-selectable")}
      style={{ tabSize }}
      tabIndex={0}
      aria-label={`Diff of ${path}`}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: "relative", minWidth: "100%", width: wrap ? "100%" : "max-content" }}>
        {virtualizer.getVirtualItems().map((v) => {
          const row = rows[v.index];
          return (
            <div
              key={v.key}
              data-index={v.index}
              ref={wrap ? virtualizer.measureElement : undefined}
              style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${v.start}px)`, minWidth: "100%" }}
            >
              {mode === "unified" ? (
                <UnifiedRowView row={row as UnifiedRow} highlighted={highlighted} selection={selection} drag={drag} onHunk={toggleHunk} />
              ) : (
                <SplitRowView row={row as SplitRow} highlighted={highlighted} selection={selection} drag={drag} onHunk={toggleHunk} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

type Drag = ReturnType<typeof useGutterDrag>;

function HunkRow({ header, hunk, selection, onHunk, gutters }: { header: string; hunk: number; selection?: LineSelection; onHunk: (h: number) => void; gutters: number }) {
  return (
    <div
      className={clsx("diff-row diff-hunk", selection && "cursor-pointer")}
      onClick={selection ? () => onHunk(hunk) : undefined}
      data-tooltip={selection ? "Click to select or deselect all changes in this hunk" : undefined}
    >
      {Array.from({ length: gutters }, (_, i) => (
        <div key={i} className="diff-gutter" />
      ))}
      <div className="diff-code">{header}</div>
    </div>
  );
}

function UnifiedRowView({ row, highlighted, selection, drag, onHunk }: { row: UnifiedRow; highlighted: Map<DiffLine, string>; selection?: LineSelection; drag: Drag; onHunk: (h: number) => void }) {
  if (row.type === "hunk") return <HunkRow header={row.header!} hunk={row.hunkIndex} selection={selection} onHunk={onHunk} gutters={2} />;
  const l = row.line!;
  if (l.kind === "noNewline") {
    return (
      <div className="diff-row">
        <div className="diff-gutter" />
        <div className="diff-gutter" />
        <div className="diff-code text-fg-muted italic">{l.content.replace(/^\\ /, "")}</div>
      </div>
    );
  }
  const kind = l.kind === "add" ? "add" : l.kind === "delete" ? "del" : null;
  const key = lineKey(row.hunkIndex, row.lineIndex!);
  const selectable = !!selection && kind !== null;
  const selected = selectable && selection!.selected.has(key);
  const gutterProps = selectable ? { onMouseDown: drag.down(key), onMouseEnter: drag.enter(key) } : {};
  return (
    <div className={clsx("diff-row", kind === "add" && "diff-add", kind === "del" && "diff-del", selected && "diff-line-selected")}>
      <div className={clsx("diff-gutter", selectable && "diff-gutter-selectable")} {...gutterProps}>
        {l.oldLine ?? ""}
      </div>
      <div className={clsx("diff-gutter", selectable && "diff-gutter-selectable")} {...gutterProps}>
        {l.newLine ?? ""}
      </div>
      <div className="diff-code">
        <span className="diff-prefix">{kind === "add" ? "+" : kind === "del" ? "-" : " "}</span>
        <span dangerouslySetInnerHTML={renderCode(l.content, highlighted.get(l), row.range, kind)} />
      </div>
    </div>
  );
}

function SplitCell({
  side,
  which,
  hunk,
  highlighted,
  noNewline,
  selection,
  drag,
}: {
  side?: { line: DiffLine; lineIndex: number; range?: Range | null };
  which: "left" | "right";
  hunk: number;
  highlighted: Map<DiffLine, string>;
  noNewline?: boolean;
  selection?: LineSelection;
  drag: Drag;
}) {
  if (!side) {
    return (
      <div className="diff-row diff-empty flex-1 basis-0 overflow-hidden">
        <div className="diff-gutter" />
        <div className="diff-code" />
      </div>
    );
  }
  const l = side.line;
  const kind = l.kind === "add" ? "add" : l.kind === "delete" ? "del" : null;
  const num = which === "left" ? l.oldLine : l.newLine;
  const key = lineKey(hunk, side.lineIndex);
  const selectable = !!selection && kind !== null;
  const selected = selectable && selection!.selected.has(key);
  return (
    <div className={clsx("diff-row flex-1 basis-0 overflow-hidden", kind === "add" && "diff-add", kind === "del" && "diff-del", selected && "diff-line-selected")}>
      <div className={clsx("diff-gutter", selectable && "diff-gutter-selectable")} {...(selectable ? { onMouseDown: drag.down(key), onMouseEnter: drag.enter(key) } : {})}>
        {num ?? ""}
      </div>
      <div className="diff-code overflow-hidden">
        <span className="diff-prefix">{kind === "add" ? "+" : kind === "del" ? "-" : " "}</span>
        <span dangerouslySetInnerHTML={renderCode(l.content, highlighted.get(l), side.range, kind)} />
        {noNewline && (
          <span className="ml-2 text-fg-muted italic" title="No newline at end of file">
            ⏎̸
          </span>
        )}
      </div>
    </div>
  );
}

function SplitRowView({ row, highlighted, selection, drag, onHunk }: { row: SplitRow; highlighted: Map<DiffLine, string>; selection?: LineSelection; drag: Drag; onHunk: (h: number) => void }) {
  if (row.type === "hunk") return <HunkRow header={row.header!} hunk={row.hunkIndex} selection={selection} onHunk={onHunk} gutters={1} />;
  return (
    <div className="flex">
      <SplitCell side={row.left} which="left" hunk={row.hunkIndex} highlighted={highlighted} noNewline={row.noNewlineLeft} selection={selection} drag={drag} />
      <div className="w-px flex-none bg-line" />
      <SplitCell side={row.right} which="right" hunk={row.hunkIndex} highlighted={highlighted} noNewline={row.noNewlineRight} selection={selection} drag={drag} />
    </div>
  );
}

export function TooLargeDiff({ onShow }: { onShow: () => void }) {
  return (
    <EmptyState icon={<FileWarning size={36} />} title="This diff is very large">
      Rendering it may slow Gitvora down.
      <div className="mt-3">
        <button type="button" className="btn" onClick={onShow}>
          Show diff anyway
        </button>
      </div>
    </EmptyState>
  );
}
