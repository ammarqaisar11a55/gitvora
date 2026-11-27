import type { Commit } from "@/types";

export interface RefLabel {
  kind: "head" | "branch" | "remote" | "tag";
  name: string;
}

/** Turn `git log --format=%D` decorations into display labels. */
export function parseRefs(commit: Commit): RefLabel[] {
  const labels: RefLabel[] = [];
  for (const raw of commit.refs) {
    if (raw.startsWith("HEAD -> ")) {
      labels.push({ kind: "head", name: raw.slice(8) });
    } else if (raw === "HEAD") {
      labels.push({ kind: "head", name: "HEAD" });
    } else if (raw.startsWith("tag: ")) {
      labels.push({ kind: "tag", name: raw.slice(5) });
    } else if (raw.endsWith("/HEAD")) {
      continue;
    } else if (raw.includes("/")) {
      labels.push({ kind: "remote", name: raw });
    } else {
      labels.push({ kind: "branch", name: raw });
    }
  }
  return labels;
}

/** Sanitise free text into a valid-looking branch name, as the user types. */
export function sanitizeBranchName(name: string): string {
  return name
    .replace(/\s+/g, "-")
    .replace(/[~^:?*[\\\x00-\x1f\x7f]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/@\{/g, "-")
    .replace(/\/{2,}/g, "/")
    .replace(/^[-./]+/, "");
}

export function isValidBranchName(name: string): boolean {
  if (!name || name.length > 255) return false;
  if (name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith(".") || name.endsWith(".lock")) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{") || name === "@") return false;
  if (/[\s~^:?*[\\\x00-\x1f\x7f]/.test(name)) return false;
  return !name.split("/").some((c) => c.startsWith(".") || c.endsWith(".lock"));
}
