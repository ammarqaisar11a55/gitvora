import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowUp, GitCompareArrows, Tag as TagIcon, X } from "lucide-react";
import clsx from "clsx";
import { useRepo } from "@/store/repo";
import { useUi } from "@/store/ui";
import * as actions from "@/store/actions";
import { openCreateBranch, openCreateTag, openInteractiveRebase } from "@/store/commands";
import { Avatar } from "@/components/common/Avatar";
import { FilterInput } from "@/components/common/FilterInput";
import { showContextMenu } from "@/components/common/ContextMenu";
import { Spinner } from "@/components/common/Spinner";
import { relativeTime, fullDate } from "@/utils/time";
import { parseRefs } from "@/utils/refs";
import type { Commit } from "@/types";

const ROW = 50;

export function HistoryList() {
  const commits = useRepo((s) => s.commits);
  const compare = useRepo((s) => s.compare);
  const loading = useRepo((s) => s.historyLoading);
  const done = useRepo((s) => s.historyDone);
  const selected = useRepo((s) => s.selectedCommit);
  const select = useRepo((s) => s.selectCommit);
  const unpushed = useRepo((s) => s.unpushed);
  const search = useRepo((s) => s.historySearch);
  const setSearch = useRepo((s) => s.setHistorySearch);
  const status = useRepo((s) => s.status);
  const info = useRepo((s) => s.info);
  const tags = useRepo((s) => s.tags);
  const focused = useUi((s) => s.listFocused === "history");
  const setFocused = useUi((s) => s.setListFocused);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(search);

  useEffect(() => setQuery(search), [search]);
  useEffect(() => {
    const t = setTimeout(() => query !== search && setSearch(query), 350);
    return () => clearTimeout(t);
  }, [query, search, setSearch]);

  const remoteIsGitHub = info?.remotes.some((r) => r.hosted?.kind === "gitHub" || r.hosted?.kind === "gitHubEnterprise") ?? false;
  const origin = info?.remotes.find((r) => r.name === "origin") ?? info?.remotes[0];
  const tagsBySha = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const t of tags) m.set(t.target, [...(m.get(t.target) ?? []), t.name]);
    return m;
  }, [tags]);

  const virtualizer = useVirtualizer({ count: commits.length + (done ? 0 : 1), getScrollElement: () => scrollRef.current, estimateSize: () => ROW, overscan: 15 });
  const items = virtualizer.getVirtualItems();

  // Lazy-load more history when the end of the list becomes visible.
  useEffect(() => {
    const last = items[items.length - 1];
    if (last && last.index >= commits.length - 1 && !done && !loading) void useRepo.getState().loadHistory(false).catch(() => {});
  }, [items, commits.length, done, loading]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const idx = commits.findIndex((c) => c.sha === selected);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(0, Math.min(commits.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)));
      if (commits[next]) {
        select(commits[next].sha);
        virtualizer.scrollToIndex(next, { align: "auto" });
      }
    }
  };

  const menu = (e: React.MouseEvent, c: Commit) => {
    select(c.sha);
    const isHead = c.sha === status?.headOid;
    const pushed = !!status?.upstream && !unpushed.has(c.sha);
    showContextMenu(e, [
      { label: "Undo commit…", hidden: !isHead, disabled: c.parents.length > 1, onClick: () => void actions.undoLastCommit() },
      { label: `Reset ${status?.branch ?? "branch"} to this commit…`, hidden: isHead, disabled: !status?.branch, onClick: () => void actions.resetToCommit(c.sha, c.shortSha) },
      { label: "Check out commit…", onClick: () => void actions.checkoutCommit(c.sha, c.shortSha) },
      { separator: true },
      { label: "Reword…", disabled: !!compare || c.parents.length > 1, onClick: () => void openInteractiveRebase(c.sha, { sha: c.sha, action: "reword" }) },
      {
        label: "Squash into previous commit…",
        disabled: !!compare || !!search || c.parents.length !== 1 || commits[commits.indexOf(c) + 1]?.sha !== c.parents[0],
        onClick: () => void openInteractiveRebase(commits[commits.indexOf(c) + 1].sha, { sha: c.sha, action: "squash" }),
      },
      { label: "Drop commit…", disabled: !!compare || c.parents.length > 1, onClick: () => void openInteractiveRebase(c.sha, { sha: c.sha, action: "drop" }) },
      { label: "Edit history from here…", disabled: !!compare || c.parents.length > 1, onClick: () => void openInteractiveRebase(c.sha) },
      { separator: true },
      { label: "Revert changes in commit…", onClick: () => void actions.revertCommit(c.sha, c.summary) },
      { label: `Cherry-pick onto ${status?.branch ?? "current branch"}`, disabled: isHead, onClick: () => void actions.cherryPick([c.sha]) },
      { label: "Create branch from commit…", onClick: () => void openCreateBranch({ sha: c.sha, label: c.shortSha }) },
      { label: "Create tag…", onClick: () => void openCreateTag(c.sha, c.shortSha) },
      { separator: true },
      { label: "Copy SHA", onClick: () => void actions.copyText(c.sha, "Commit SHA copied") },
      { label: "Copy short SHA", onClick: () => void actions.copyText(c.shortSha, "Commit SHA copied") },
      { label: "Copy commit message", onClick: () => void actions.copyText(c.body ? `${c.summary}\n\n${c.body}` : c.summary, "Message copied") },
      { label: `View on ${origin?.hosted?.host ?? "remote"}`, hidden: !origin?.hosted, disabled: !pushed, onClick: () => void actions.openUrl(commitUrl(origin!.hosted!.webUrl, origin!.hosted!.kind, c.sha)) },
    ]);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CompareBar />
      <div className="flex-none border-b border-line p-2">
        <FilterInput value={query} onChange={setQuery} placeholder="Search commit messages" />
      </div>
      <div
        ref={scrollRef}
        className={clsx("min-h-0 flex-1 overflow-y-auto", focused && "list-focused")}
        tabIndex={0}
        role="listbox"
        aria-label="Commit history"
        onFocus={() => setFocused("history")}
        onBlur={() => setFocused(null)}
        onKeyDown={onKeyDown}
      >
        {commits.length === 0 && !loading && (
          <div className="p-6 text-center text-fg-muted">{search ? "No commits match your search." : "No commits yet."}</div>
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {items.map((v) => {
            const c = commits[v.index];
            if (!c) {
              return (
                <div key="loader" className="absolute left-0 right-0 flex items-center justify-center gap-2 text-fg-muted" style={{ height: ROW, transform: `translateY(${v.start}px)` }}>
                  <Spinner /> Loading more…
                </div>
              );
            }
            const isSel = c.sha === selected;
            const refs = parseRefs(c).filter((r) => r.kind !== "tag");
            const tagNames = tagsBySha.get(c.sha) ?? [];
            return (
              <div
                key={c.sha}
                role="option"
                aria-selected={isSel}
                data-selected={isSel}
                className="list-row absolute left-0 right-0 gap-2 border-b border-line px-3"
                style={{ height: ROW, transform: `translateY(${v.start}px)` }}
                onClick={() => select(c.sha)}
                onContextMenu={(e) => menu(e, c)}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold" title={c.summary}>
                    {c.summary || <span className="italic text-fg-muted">Empty commit message</span>}
                  </div>
                  <div className="muted-on-select flex items-center gap-1.5 text-[11px] text-fg-muted">
                    <Avatar name={c.authorName} email={c.authorEmail} size={14} remote={remoteIsGitHub} />
                    <span className="truncate">{c.authorName}</span>
                    <span className="flex-none" title={fullDate(c.authorDate)}>
                      · {relativeTime(c.authorDate)}
                    </span>
                  </div>
                </div>
                <div className="flex flex-none items-center gap-1">
                  {refs.slice(0, 1).map((r) => (
                    <span key={r.name} className="max-w-[90px] truncate rounded-full border border-line px-1.5 text-[10px]" title={r.name}>
                      {r.name}
                    </span>
                  ))}
                  {tagNames.length > 0 && (
                    <span className="flex items-center gap-0.5 text-[10px]" title={tagNames.join(", ")}>
                      <TagIcon size={11} /> {tagNames[0]}
                    </span>
                  )}
                  {unpushed.has(c.sha) && (
                    <span data-tooltip="This commit hasn't been pushed yet">
                      <ArrowUp size={13} />
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function commitUrl(webUrl: string, kind: string, sha: string) {
  if (kind === "gitLab") return `${webUrl}/-/commit/${sha}`;
  if (kind === "bitbucket") return `${webUrl}/commits/${sha}`;
  return `${webUrl}/commit/${sha}`;
}

/** Branch comparison: show commits the current branch is behind / ahead of another branch. */
function CompareBar() {
  const compare = useRepo((s) => s.compare);
  const setCompare = useRepo((s) => s.setCompare);
  const branches = useRepo((s) => s.branches);
  const status = useRepo((s) => s.status);
  const repo = useRepo((s) => s.path);
  const [counts, setCounts] = useState<[number, number] | null>(null);
  const selectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const focus = () => selectRef.current?.focus();
    window.addEventListener("gitvora:focus-compare", focus);
    return () => window.removeEventListener("gitvora:focus-compare", focus);
  }, []);

  useEffect(() => {
    setCounts(null);
    if (!compare || !repo) return;
    let alive = true;
    void import("@/services/git").then(({ git }) =>
      git
        .aheadBehind(repo, "HEAD", compare.branch)
        .then((c) => alive && setCounts(c))
        .catch(() => {}),
    );
    return () => {
      alive = false;
    };
  }, [compare, repo, status?.headOid]);

  const options = branches.filter((b) => !b.isCurrent);
  return (
    <div className="flex-none border-b border-line p-2">
      <div className="flex items-center gap-1">
        <GitCompareArrows size={14} className="flex-none text-fg-muted" />
        <select
          ref={selectRef}
          className="select flex-1"
          value={compare?.branch ?? ""}
          aria-label="Compare with branch"
          onChange={(e) => setCompare(e.target.value ? { branch: e.target.value, direction: compare?.direction ?? "behind" } : null)}
        >
          <option value="">History of {status?.branch ?? "HEAD"}</option>
          <optgroup label="Compare with local branch">
            {options.filter((b) => !b.isRemote).map((b) => (
              <option key={b.refName} value={b.name}>
                {b.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Compare with remote branch">
            {options.filter((b) => b.isRemote).map((b) => (
              <option key={b.refName} value={b.name}>
                {b.name}
              </option>
            ))}
          </optgroup>
        </select>
        {compare && (
          <button type="button" className="btn btn-icon" onClick={() => setCompare(null)} aria-label="Clear comparison" data-tooltip="Clear comparison">
            <X size={13} />
          </button>
        )}
      </div>
      {compare && (
        <>
          <div className="mt-2 flex overflow-hidden rounded-[6px] border border-line-strong" role="tablist">
            {(["behind", "ahead"] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={compare.direction === d}
                className={clsx("flex-1 py-0.5 text-[11px]", compare.direction === d ? "bg-active text-active-fg" : "hover:bg-hover")}
                onClick={() => setCompare({ ...compare, direction: d })}
              >
                {d === "behind" ? `Behind (${counts?.[1] ?? "…"})` : `Ahead (${counts?.[0] ?? "…"})`}
              </button>
            ))}
          </div>
          {compare.direction === "behind" && (counts?.[1] ?? 0) > 0 && status?.branch && (
            <button type="button" className="btn btn-primary mt-2 w-full" onClick={() => void actions.mergeBranch(compare.branch)}>
              Merge {compare.branch} into {status.branch}
            </button>
          )}
        </>
      )}
    </div>
  );
}
