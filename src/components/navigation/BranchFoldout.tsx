import { useMemo, useState } from "react";
import { Check, CircleCheck, CircleDot, CircleX, Cloud, GitBranch, GitMerge, GitPullRequest, Plus, RefreshCw } from "lucide-react";
import clsx from "clsx";
import { useRepo } from "@/store/repo";
import { useUi } from "@/store/ui";
import { FilterList, type FilterGroup } from "@/components/common/FilterList";
import { showContextMenu } from "@/components/common/ContextMenu";
import { Avatar } from "@/components/common/Avatar";
import { EmptyState } from "@/components/common/EmptyState";
import * as actions from "@/store/actions";
import { openCreateBranch, openDeleteBranch, openMerge, openPullRequest, openRenameBranch } from "@/store/commands";
import { isoToUnix, relativeTime } from "@/utils/time";
import type { Branch, PullRequest } from "@/types";

const DEFAULT_NAMES = ["main", "master", "trunk", "develop"];

export function BranchFoldout({ left }: { left: number }) {
  const [tab, setTab] = useState<"branches" | "pulls">("branches");
  const prs = useRepo((s) => s.pullRequests);
  const info = useRepo((s) => s.info);
  const status = useRepo((s) => s.status);
  const origin = info?.remotes.find((r) => r.name === "origin") ?? info?.remotes[0];
  const github = origin?.hosted?.kind === "gitHub" || origin?.hosted?.kind === "gitHubEnterprise";
  return (
    <div
      className="pop-in absolute top-full z-30 flex h-[min(600px,calc(100vh-100px))] w-[365px] flex-col border-x border-line bg-bg"
      style={{ left, boxShadow: "4px 8px 24px var(--c-shadow)" }}
    >
      {github && (
        <div className="tab-bar flex-none" role="tablist">
          <button type="button" role="tab" className="tab" aria-selected={tab === "branches"} onClick={() => setTab("branches")}>
            Branches
          </button>
          <button type="button" role="tab" className="tab" aria-selected={tab === "pulls"} onClick={() => setTab("pulls")}>
            Pull requests <span className="count-badge">{prs.length}</span>
          </button>
        </div>
      )}
      {tab === "branches" || !github ? <BranchList /> : <PullRequestList />}
      {tab === "branches" && status?.branch && (
        <div className="flex-none border-t border-line p-2">
          <button type="button" className="btn w-full" onClick={() => void openMerge()}>
            <GitMerge size={14} /> Choose a branch to merge into <strong className="truncate">{status.branch}</strong>
          </button>
        </div>
      )}
    </div>
  );
}

function BranchList() {
  const branches = useRepo((s) => s.branches);
  const status = useRepo((s) => s.status);
  const setFoldout = useUi((s) => s.setFoldout);
  const current = status?.branch ?? null;

  const groups = useMemo<FilterGroup<Branch>[]>(() => {
    const local = branches.filter((b) => !b.isRemote);
    const localNames = new Set(local.map((b) => b.name));
    // Remote branches without a local counterpart can be checked out as new tracking branches.
    const remoteOnly = branches.filter((b) => b.isRemote && !localNames.has(b.name.split("/").slice(1).join("/")));
    const def = local.find((b) => DEFAULT_NAMES.includes(b.name));
    const recent = [...local]
      .filter((b) => b !== def)
      .sort((a, b) => b.lastCommitDate - a.lastCommitDate)
      .slice(0, 5);
    const recentSet = new Set(recent.map((b) => b.name));
    const others = local.filter((b) => b !== def && !recentSet.has(b.name)).sort((a, b) => a.name.localeCompare(b.name));
    return [
      { id: "default", label: "Default branch", items: def ? [def] : [] },
      { id: "recent", label: "Recent branches", items: recent },
      { id: "other", label: "Other branches", items: others },
      { id: "remote", label: "Remote branches", items: remoteOnly.sort((a, b) => a.name.localeCompare(b.name)) },
    ];
  }, [branches]);

  const choose = (b: Branch) => {
    setFoldout(null);
    if (b.isCurrent) return;
    void actions.switchBranch(b.name, b.isRemote);
  };

  const menu = (e: React.MouseEvent, b: Branch) =>
    showContextMenu(e, [
      { label: b.isRemote ? "Check out as new branch" : "Switch to branch", disabled: b.isCurrent, onClick: () => choose(b) },
      { label: "Copy branch name", onClick: () => void actions.copyText(b.isRemote ? b.name.split("/").slice(1).join("/") : b.name, "Branch name copied") },
      { separator: true },
      { label: `Merge into ${current ?? "current branch"}`, disabled: b.isCurrent || !current, onClick: () => (setFoldout(null), void actions.mergeBranch(b.name)) },
      { label: `Rebase ${current ?? "current branch"} onto this branch`, disabled: b.isCurrent || !current, onClick: () => (setFoldout(null), void actions.rebaseOnto(b.name)) },
      {
        label: "Compare to current branch",
        disabled: b.isCurrent,
        onClick: () => {
          setFoldout(null);
          useRepo.getState().setTab("history");
          useRepo.getState().setCompare({ branch: b.name, direction: "behind" });
        },
      },
      { label: "Create branch from here…", onClick: () => (setFoldout(null), void openCreateBranch({ sha: b.name, label: b.name })) },
      { separator: true },
      { label: "Rename…", hidden: b.isRemote, onClick: () => (setFoldout(null), void openRenameBranch(b.name)) },
      { label: "Delete…", hidden: b.isRemote, danger: true, disabled: b.isCurrent, onClick: () => (setFoldout(null), void openDeleteBranch(b.name)) },
      {
        label: "Delete from remote…",
        hidden: !b.isRemote,
        danger: true,
        onClick: async () => {
          setFoldout(null);
          const [remote, ...rest] = b.name.split("/");
          const name = rest.join("/");
          const { confirmAction } = await import("@/components/common/ConfirmDialog");
          const { ok } = await confirmAction({
            title: "Delete remote branch",
            message: `Delete “${name}” from ${remote}? Others who use this branch will no longer be able to fetch it.`,
            confirmLabel: "Delete",
            danger: true,
          });
          if (ok) await actions.run("Delete remote branch", (r) => import("@/services/git").then(({ git }) => git.deleteRemoteBranch(r, remote, name)));
        },
      },
    ]);

  return (
    <FilterList
      groups={groups}
      getKey={(b) => b.refName}
      getText={(b) => b.name}
      selectedKey={branches.find((b) => b.isCurrent)?.refName}
      placeholder="Filter branches"
      emptyText="No branches match your filter."
      onSelect={choose}
      onContextMenu={menu}
      filterExtra={
        <button type="button" className="btn flex-none" onClick={() => (setFoldout(null), void openCreateBranch())}>
          <Plus size={13} /> New branch
        </button>
      }
      renderItem={(b) => (
        <div className="flex min-w-0 flex-1 items-center gap-2 py-1">
          {b.isCurrent ? <Check size={14} className="flex-none" /> : b.isRemote ? <Cloud size={14} className="flex-none opacity-70" /> : <GitBranch size={14} className="flex-none opacity-70" />}
          <span className={clsx("min-w-0 flex-1 truncate", b.isCurrent && "font-semibold")}>{b.name}</span>
          {(b.ahead > 0 || b.behind > 0) && (
            <span className="muted-on-select flex-none text-[11px] text-fg-muted" data-tooltip={`${b.ahead} ahead, ${b.behind} behind ${b.upstream}`}>
              {b.behind > 0 && `↓${b.behind}`} {b.ahead > 0 && `↑${b.ahead}`}
            </span>
          )}
          {b.upstreamGone && <span className="muted-on-select flex-none text-[11px] text-fg-muted" data-tooltip="Upstream branch was deleted">gone</span>}
          <span className="muted-on-select flex-none text-[11px] text-fg-muted">{relativeTime(b.lastCommitDate)}</span>
        </div>
      )}
    />
  );
}

function ChecksIcon({ checks }: { checks: PullRequest["checks"] }) {
  if (checks === "success") return <CircleCheck size={12} className="text-success" aria-label="Checks passed" />;
  if (checks === "failure") return <CircleX size={12} className="text-danger" aria-label="Checks failed" />;
  if (checks === "pending") return <CircleDot size={12} className="text-warning" aria-label="Checks pending" />;
  return null;
}

function PullRequestList() {
  const prs = useRepo((s) => s.pullRequests);
  const error = useRepo((s) => s.pullRequestsError);
  const branches = useRepo((s) => s.branches);
  const info = useRepo((s) => s.info);
  const setFoldout = useUi((s) => s.setFoldout);
  const [refreshing, setRefreshing] = useState(false);
  const origin = info?.remotes.find((r) => r.name === "origin") ?? info?.remotes[0];

  const refresh = async () => {
    setRefreshing(true);
    await useRepo.getState().refreshPullRequests();
    setRefreshing(false);
  };

  const checkout = async (pr: PullRequest) => {
    setFoldout(null);
    const sameRepo = !pr.headRepo || pr.headRepo.toLowerCase() === `${origin?.hosted?.owner}/${origin?.hosted?.name}`.toLowerCase();
    if (!sameRepo) {
      void actions.openUrl(pr.htmlUrl);
      return;
    }
    const remote = origin?.name ?? "origin";
    const local = branches.find((b) => !b.isRemote && b.name === pr.headRef);
    if (local) return actions.switchBranch(local.name, false);
    if (!branches.some((b) => b.isRemote && b.name === `${remote}/${pr.headRef}`)) await actions.fetchRemote(remote);
    return actions.switchBranch(`${remote}/${pr.headRef}`, true);
  };

  if (!origin?.accountId) {
    return (
      <EmptyState icon={<GitPullRequest size={32} />} title="Sign in to see pull requests">
        <button type="button" className="btn btn-primary mt-2" onClick={() => (setFoldout(null), useUi.getState().openSettings("accounts"))}>
          Sign in
        </button>
      </EmptyState>
    );
  }
  return (
    <FilterList
      groups={[{ id: "prs", label: "", items: prs }]}
      getKey={(p) => String(p.number)}
      getText={(p) => `#${p.number} ${p.title} ${p.author ?? ""} ${p.headRef}`}
      placeholder="Filter pull requests"
      rowHeight={50}
      emptyText={error ?? "There are no open pull requests in this repository."}
      onSelect={(p) => void checkout(p)}
      onContextMenu={(e, p) =>
        showContextMenu(e, [
          { label: "Check out branch", onClick: () => void checkout(p) },
          { label: "Open in browser", onClick: () => void actions.openUrl(p.htmlUrl) },
          { label: "Copy link", onClick: () => void actions.copyText(p.htmlUrl, "Link copied") },
        ])
      }
      filterExtra={
        <button type="button" className="btn btn-icon flex-none" onClick={() => void refresh()} data-tooltip="Refresh pull requests" aria-label="Refresh pull requests">
          <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
        </button>
      }
      footer={
        <div className="flex-none border-t border-line p-2">
          <button type="button" className="btn w-full" onClick={() => (setFoldout(null), void openPullRequest())}>
            <GitPullRequest size={14} /> Create pull request
          </button>
        </div>
      }
      renderItem={(p) => (
        <div className="flex min-w-0 flex-1 items-start gap-2 py-1.5">
          <GitPullRequest size={14} className={clsx("mt-0.5 flex-none", p.draft ? "text-fg-muted" : "text-success")} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{p.title}</div>
            <div className="muted-on-select flex items-center gap-1 truncate text-[11px] text-fg-muted">
              #{p.number} opened {relativeTime(isoToUnix(p.createdAt))} by
              {p.author && <Avatar name={p.author} url={p.authorAvatarUrl} size={12} />}
              {p.author}
              {p.draft && " · Draft"}
              <ChecksIcon checks={p.checks} />
            </div>
          </div>
        </div>
      )}
    />
  );
}
