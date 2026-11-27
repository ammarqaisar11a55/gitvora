import { SquareArrowRight, SquareDot, SquareMinus, SquarePlus, TriangleAlert, Copy } from "lucide-react";
import type { ChangeKind } from "@/types";

const LABELS: Record<string, string> = {
  modified: "Modified",
  added: "Added",
  untracked: "New",
  deleted: "Deleted",
  renamed: "Renamed",
  copied: "Copied",
  typeChanged: "Type changed",
  conflicted: "Conflicted",
};

/** Map a single-letter git status (A, M, D, R, C, T) to a change kind. */
export function kindFromLetter(letter: string): ChangeKind {
  switch (letter) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "copied";
    case "T":
      return "typeChanged";
    case "U":
      return "conflicted";
    default:
      return "modified";
  }
}

export function FileStatusIcon({ kind, size = 14 }: { kind: ChangeKind; size?: number }) {
  const label = LABELS[kind] ?? kind;
  const common = { size, "aria-label": label, strokeWidth: 2 } as const;
  switch (kind) {
    case "added":
    case "untracked":
      return <SquarePlus {...common} className="flex-none text-st-new" />;
    case "deleted":
      return <SquareMinus {...common} className="flex-none text-st-deleted" />;
    case "renamed":
      return <SquareArrowRight {...common} className="flex-none text-st-renamed" />;
    case "copied":
      return <Copy {...common} className="flex-none text-st-renamed" />;
    case "conflicted":
      return <TriangleAlert {...common} className="flex-none text-st-conflicted" />;
    default:
      return <SquareDot {...common} className="flex-none text-st-modified" />;
  }
}

export function statusLabel(kind: ChangeKind): string {
  return LABELS[kind] ?? kind;
}
