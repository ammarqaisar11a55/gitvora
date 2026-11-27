import { describe, expect, it } from "vitest";
import { basename, cloneDirName, dirname, extension, joinPath, tildify } from "./path";
import { isValidBranchName, parseRefs, sanitizeBranchName } from "./refs";
import { formatBytes, relativeTime } from "./time";
import { changedRanges } from "./wordDiff";
import { displayAccelerator, resolveShortcut } from "./shortcuts";
import { avatarUrlForEmail, initials } from "./avatar";
import { languageFor } from "./highlight";
import type { Commit } from "@/types";

describe("path", () => {
  it("splits paths", () => {
    expect(basename("/a/b/c.txt")).toBe("c.txt");
    expect(dirname("src/a/b.ts")).toBe("src/a");
    expect(dirname("b.ts")).toBe("");
    expect(extension("x/y.TSX")).toBe("tsx");
    expect(extension(".gitignore")).toBe("");
    expect(joinPath("/home/u/", "/proj/")).toBe("/home/u/proj");
    expect(tildify("/home/alice/code/x")).toBe("~/code/x");
  });
  it("derives clone folder names", () => {
    expect(cloneDirName("https://github.com/a/b.git")).toBe("b");
    expect(cloneDirName("git@gitlab.com:g/s/p.git")).toBe("p");
  });
});

describe("refs", () => {
  it("validates branch names like git", () => {
    expect(isValidBranchName("feature/x")).toBe(true);
    for (const bad of ["", "-x", "a..b", "a b", "a~", "a^", "a:", "x/", ".x", "a.lock", "a@{b"]) expect(isValidBranchName(bad)).toBe(false);
  });
  it("sanitizes typed names", () => {
    expect(sanitizeBranchName("my new branch")).toBe("my-new-branch");
    expect(sanitizeBranchName("--x")).toBe("x");
    expect(isValidBranchName(sanitizeBranchName("fix: crash ~ on ^ start"))).toBe(true);
  });
  it("parses decorations", () => {
    const c = { refs: ["HEAD -> main", "origin/main", "origin/HEAD", "tag: v1", "feature"] } as Commit;
    expect(parseRefs(c)).toEqual([
      { kind: "head", name: "main" },
      { kind: "remote", name: "origin/main" },
      { kind: "tag", name: "v1" },
      { kind: "branch", name: "feature" },
    ]);
  });
});

describe("time", () => {
  it("formats relative times", () => {
    const now = 1_700_000_000;
    expect(relativeTime(now - 10, now)).toBe("just now");
    expect(relativeTime(now - 300, now)).toBe("5 minutes ago");
    expect(relativeTime(now - 3 * 3600, now)).toBe("3 hours ago");
    expect(relativeTime(now - 86400 * 1.2, now)).toBe("yesterday");
    expect(relativeTime(now - 86400 * 5, now)).toBe("5 days ago");
  });
  it("formats bytes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});

describe("wordDiff", () => {
  it("finds the changed middle", () => {
    expect(changedRanges("const a = 1;", "const a = 2;")).toEqual({ a: { start: 10, end: 11 }, b: { start: 10, end: 11 } });
    expect(changedRanges("abc", "xyz")).toBeNull();
    expect(changedRanges("same", "same")).toBeNull();
  });
});

describe("shortcuts", () => {
  it("resolves overrides and displays", () => {
    expect(resolveShortcut("repository.push", {})).toBe("Mod+P");
    expect(resolveShortcut("repository.push", { "repository.push": "Mod+Alt+P" })).toBe("Mod+Alt+P");
    expect(displayAccelerator("Mod+Shift+P")).toBe("Ctrl+Shift+P");
  });
});

describe("avatars", () => {
  it("derives GitHub avatar urls", () => {
    expect(avatarUrlForEmail("123+octo@users.noreply.github.com")).toContain("/u/123");
    expect(avatarUrlForEmail("me@example.com")).toContain("email=me%40example.com");
    expect(avatarUrlForEmail("")).toBeNull();
    expect(initials("Ada Lovelace")).toBe("AL");
  });
});

describe("highlight", () => {
  it("detects languages", () => {
    expect(languageFor("src/main.rs")).toBe("rust");
    expect(languageFor("Dockerfile")).toBe("dockerfile");
    expect(languageFor("a.unknown")).toBeNull();
  });
});
