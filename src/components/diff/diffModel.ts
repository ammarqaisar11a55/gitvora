// Turns a parsed FileDiff into renderable rows for unified and split views.
import type { DiffLine, FileDiff } from "@/types";
import { changedRanges, type Range } from "@/utils/wordDiff";

export interface UnifiedRow {
  type: "hunk" | "line";
  hunkIndex: number;
  /** Index of the line within its hunk (for line selection). */
  lineIndex?: number;
  header?: string;
  line?: DiffLine;
  /** Intra-line changed range for paired modifications. */
  range?: Range | null;
}

export interface SplitSide {
  line: DiffLine;
  lineIndex: number;
  range?: Range | null;
}

export interface SplitRow {
  type: "hunk" | "line";
  hunkIndex: number;
  header?: string;
  left?: SplitSide;
  right?: SplitSide;
  /** "\ No newline at end of file" markers attached to this row. */
  noNewlineLeft?: boolean;
  noNewlineRight?: boolean;
}

/** Pair runs of deletions with the following additions (for word diffs and split view). */
function pairRuns(lines: DiffLine[]): { dels: DiffLine[]; adds: DiffLine[]; start: number; end: number }[] {
  const runs: { dels: DiffLine[]; adds: DiffLine[]; start: number; end: number }[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind === "delete" || lines[i].kind === "add") {
      const start = i;
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && (lines[i].kind === "delete" || lines[i].kind === "noNewline")) {
        if (lines[i].kind === "delete") dels.push(lines[i]);
        i++;
      }
      while (i < lines.length && (lines[i].kind === "add" || lines[i].kind === "noNewline")) {
        if (lines[i].kind === "add") adds.push(lines[i]);
        i++;
      }
      runs.push({ dels, adds, start, end: i });
    } else {
      i++;
    }
  }
  return runs;
}

export function buildUnifiedRows(diff: FileDiff): UnifiedRow[] {
  const rows: UnifiedRow[] = [];
  diff.hunks.forEach((h, hi) => {
    rows.push({ type: "hunk", hunkIndex: hi, header: h.header });
    const ranges = new Map<DiffLine, Range | null>();
    for (const run of pairRuns(h.lines)) {
      const n = Math.min(run.dels.length, run.adds.length);
      for (let k = 0; k < n; k++) {
        const r = changedRanges(run.dels[k].content, run.adds[k].content);
        ranges.set(run.dels[k], r?.a ?? null);
        ranges.set(run.adds[k], r?.b ?? null);
      }
    }
    h.lines.forEach((line, li) => rows.push({ type: "line", hunkIndex: hi, lineIndex: li, line, range: ranges.get(line) }));
  });
  return rows;
}

export function buildSplitRows(diff: FileDiff): SplitRow[] {
  const rows: SplitRow[] = [];
  diff.hunks.forEach((h, hi) => {
    rows.push({ type: "hunk", hunkIndex: hi, header: h.header });
    let i = 0;
    const lines = h.lines;
    const idx = new Map<DiffLine, number>(lines.map((l, n) => [l, n]));
    while (i < lines.length) {
      const l = lines[i];
      if (l.kind === "context") {
        rows.push({ type: "line", hunkIndex: hi, left: { line: l, lineIndex: i }, right: { line: l, lineIndex: i } });
        i++;
      } else if (l.kind === "noNewline") {
        const last = rows[rows.length - 1];
        if (last) {
          last.noNewlineLeft = !!last.left;
          last.noNewlineRight = !!last.right;
        }
        i++;
      } else {
        const dels: DiffLine[] = [];
        const adds: DiffLine[] = [];
        let delNoNl = false;
        let addNoNl = false;
        while (i < lines.length && (lines[i].kind === "delete" || (lines[i].kind === "noNewline" && adds.length === 0))) {
          if (lines[i].kind === "delete") dels.push(lines[i]);
          else delNoNl = true;
          i++;
        }
        while (i < lines.length && (lines[i].kind === "add" || (lines[i].kind === "noNewline" && adds.length > 0))) {
          if (lines[i].kind === "add") adds.push(lines[i]);
          else addNoNl = true;
          i++;
        }
        const n = Math.max(dels.length, adds.length);
        for (let k = 0; k < n; k++) {
          const d = dels[k];
          const a = adds[k];
          const r = d && a ? changedRanges(d.content, a.content) : null;
          rows.push({
            type: "line",
            hunkIndex: hi,
            left: d ? { line: d, lineIndex: idx.get(d)!, range: r?.a ?? null } : undefined,
            right: a ? { line: a, lineIndex: idx.get(a)!, range: r?.b ?? null } : undefined,
            noNewlineLeft: delNoNl && k === dels.length - 1,
            noNewlineRight: addNoNl && k === adds.length - 1,
          });
        }
      }
    }
  });
  return rows;
}

/** Selection key for a line: "hunk:line". */
export const lineKey = (hunk: number, line: number) => `${hunk}:${line}`;

/** Keys of all selectable (added / deleted) lines in a hunk. */
export function hunkLineKeys(diff: { hunks: { lines: DiffLine[] }[] }, hunk: number): string[] {
  return diff.hunks[hunk].lines.flatMap((l, li) => (l.kind === "add" || l.kind === "delete" ? [lineKey(hunk, li)] : []));
}
