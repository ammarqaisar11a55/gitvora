import { forwardRef, useImperativeHandle, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FileWarning } from "lucide-react";
import clsx from "clsx";
import type { DiffLine, FileDiff } from "@/types";
import { highlightLines, escapeHtml } from "@/utils/highlight";
import type { Range } from "@/utils/wordDiff";
import { buildSplitRows, buildUnifiedRows, type SplitRow, type UnifiedRow } from "./diffModel";
import { EmptyState } from "@/components/common/EmptyState";

const ROW = 20;
/** Skip syntax highlighting for very large diffs to keep rendering fast. */
const HIGHLIGHT_LIMIT = 8000;

export interface DiffViewerHandle {
  nextHunk: () => void;
  prevHunk: () => void;
}

interface DiffViewerProps {
  diff: FileDiff;
  path: string;
  mode: "unified" | "split";
  wrap?: boolean;
  tabSize?: number;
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

export const DiffViewer = forwardRef<DiffViewerHandle, DiffViewerProps>(function DiffViewer({ diff, path, mode, wrap: wrapPref, tabSize = 4 }, ref) {
  // Split view wraps long lines so both columns stay aligned and scroll together.
  const wrap = wrapPref || mode === "split";
  const scrollRef = useRef<HTMLDivElement>(null);
  const highlighted = useHighlighted(diff, path);
  const unified = useMemo(() => (mode === "unified" ? buildUnifiedRows(diff) : []), [diff, mode]);
  const split = useMemo(() => (mode === "split" ? buildSplitRows(diff) : []), [diff, mode]);
  const rows: (UnifiedRow | SplitRow)[] = mode === "unified" ? unified : split;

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

  return (
    <div
      ref={scrollRef}
      className={clsx("diff selectable h-full overflow-auto bg-bg", wrap && "diff-wrap")}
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
                <UnifiedRowView row={row as UnifiedRow} highlighted={highlighted} />
              ) : (
                <SplitRowView row={row as SplitRow} highlighted={highlighted} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

function UnifiedRowView({ row, highlighted }: { row: UnifiedRow; highlighted: Map<DiffLine, string> }) {
  if (row.type === "hunk") {
    return (
      <div className="diff-row diff-hunk">
        <div className="diff-gutter" />
        <div className="diff-gutter" />
        <div className="diff-code">{row.header}</div>
      </div>
    );
  }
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
  return (
    <div className={clsx("diff-row", kind === "add" && "diff-add", kind === "del" && "diff-del")}>
      <div className="diff-gutter">{l.oldLine ?? ""}</div>
      <div className="diff-gutter">{l.newLine ?? ""}</div>
      <div className="diff-code">
        <span className="diff-prefix">{kind === "add" ? "+" : kind === "del" ? "-" : " "}</span>
        <span dangerouslySetInnerHTML={renderCode(l.content, highlighted.get(l), row.range, kind)} />
      </div>
    </div>
  );
}

function SplitCell({ side, which, highlighted, noNewline }: { side?: { line: DiffLine; range?: Range | null }; which: "left" | "right"; highlighted: Map<DiffLine, string>; noNewline?: boolean }) {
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
  return (
    <div className={clsx("diff-row flex-1 basis-0 overflow-hidden", kind === "add" && "diff-add", kind === "del" && "diff-del")}>
      <div className="diff-gutter">{num ?? ""}</div>
      <div className="diff-code overflow-hidden">
        <span className="diff-prefix">{kind === "add" ? "+" : kind === "del" ? "-" : " "}</span>
        <span dangerouslySetInnerHTML={renderCode(l.content, highlighted.get(l), side.range, kind)} />
        {noNewline && <span className="ml-2 text-fg-muted italic" title="No newline at end of file">⏎̸</span>}
      </div>
    </div>
  );
}

function SplitRowView({ row, highlighted }: { row: SplitRow; highlighted: Map<DiffLine, string> }) {
  if (row.type === "hunk") {
    return (
      <div className="diff-row diff-hunk">
        <div className="diff-gutter" />
        <div className="diff-code">{row.header}</div>
      </div>
    );
  }
  return (
    <div className="flex">
      <SplitCell side={row.left} which="left" highlighted={highlighted} noNewline={row.noNewlineLeft} />
      <div className="w-px flex-none bg-line" />
      <SplitCell side={row.right} which="right" highlighted={highlighted} noNewline={row.noNewlineRight} />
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
