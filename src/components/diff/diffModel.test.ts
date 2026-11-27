import { describe, expect, it } from "vitest";
import { buildSplitRows, buildUnifiedRows } from "./diffModel";
import type { FileDiff } from "@/types";

const diff: FileDiff = {
  oldPath: "a.txt",
  newPath: "a.txt",
  status: "modified",
  binary: false,
  oldMode: null,
  newMode: null,
  similarity: null,
  additions: 3,
  deletions: 1,
  tooLarge: false,
  hunks: [
    {
      header: "@@ -1,3 +1,5 @@",
      oldStart: 1,
      oldCount: 3,
      newStart: 1,
      newCount: 5,
      section: "",
      lines: [
        { kind: "context", content: "one", oldLine: 1, newLine: 1 },
        { kind: "delete", content: "let x = 1;", oldLine: 2, newLine: null },
        { kind: "add", content: "let x = 2;", oldLine: null, newLine: 2 },
        { kind: "add", content: "extra", oldLine: null, newLine: 3 },
        { kind: "context", content: "three", oldLine: 3, newLine: 4 },
        { kind: "add", content: "last", oldLine: null, newLine: 5 },
        { kind: "noNewline", content: "\\ No newline at end of file", oldLine: null, newLine: null },
      ],
    },
  ],
};

describe("diff model", () => {
  it("builds unified rows with intra-line ranges", () => {
    const rows = buildUnifiedRows(diff);
    expect(rows[0].type).toBe("hunk");
    expect(rows).toHaveLength(8);
    expect(rows[2].range).toEqual({ start: 8, end: 9 });
    expect(rows[3].range).toEqual({ start: 8, end: 9 });
    expect(rows[4].range).toBeUndefined();
  });

  it("pairs deletions and additions in split rows", () => {
    const rows = buildSplitRows(diff);
    // hunk, context, paired change, add-only, context, add-only(+noNewline)
    expect(rows).toHaveLength(6);
    expect(rows[2].left?.line.content).toBe("let x = 1;");
    expect(rows[2].right?.line.content).toBe("let x = 2;");
    expect(rows[3].left).toBeUndefined();
    expect(rows[3].right?.line.content).toBe("extra");
    expect(rows[4].left?.line.oldLine).toBe(3);
    expect(rows[4].right?.line.newLine).toBe(4);
    expect(rows[5].noNewlineRight).toBe(true);
  });
});
