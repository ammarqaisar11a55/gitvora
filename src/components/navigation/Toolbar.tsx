import { useEffect, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CloudUpload,
  GitBranch,
  GitPullRequest,
  RefreshCw,
  BookMarked,
  CircleSlash,
} from "lucide-react";
import clsx from "clsx";
import { useUi } from "@/store/ui";
import { useRepo, useCurrentBranch, defaultRemote } from "@/store/repo";
import { useApp } from "@/store/app";
import * as actions from "@/store/actions";
import { showContextMenu } from "@/components/common/ContextMenu";
import { relativeTime } from "@/utils/time";
import { RepositoryFoldout } from "./RepositoryFoldout";
import { BranchFoldout } from "./BranchFoldout";
import { openPullRequest } from "@/store/commands";
import { basename } from "@/utils/path";

export function Toolbar() {
  const foldout = useUi((s) => s.foldout);
  const setFoldout = useUi((s) => s.setFoldout);
  const sidebarWidth = useApp((s) => s.preferences?.sidebarWidth ?? 260);
  const path = useRepo((s) => s.path);

  useEffect(() => {
    if (!foldout) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFoldout(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [foldout, setFoldout]);

  return (
    <div className="relative z-30 flex-none">
      <div className="flex h-[50px] border-b border-black bg-toolbar text-toolbar-fg" role="toolbar" aria-label="Repository toolbar">
        <ToolbarButton
          width={sidebarWidth}
          icon={<BookMarked size={16} />}
          description="Current repository"
          title={path ? basename(path) : "Select a repository"}
          open={foldout === "repository"}
          dropdown
          onClick={() => setFoldout(foldout === "repository" ? null : "repository")}
        />
        {path && <BranchButton />}
        {path && <SyncButton />}
        <div className="flex-1" />
        {path && <PullRequestButton />}
      </div>
      {foldout && (
        <div className="absolute left-0 right-0 top-full h-[100vh]" style={{ background: "rgba(0,0,0,0.15)" }} onMouseDown={() => setFoldout(null)} />
      )}
      {foldout === "repository" && <RepositoryFoldout />}
      {foldout === "branch" && path && <BranchFoldout left={sidebarWidth} />}
    </div>
  );
}

function ToolbarButton({
  icon,
  description,
  title,
  open,
  dropdown,
  onClick,
  onContextMenu,
  width,
  disabled,
  progress,
  tooltip,
  extra,
}: {
  icon: ReactNode;
  description: ReactNode;
  title: ReactNode;
  open?: boolean;
  dropdown?: boolean;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  width?: number;
  disabled?: boolean;
  progress?: boolean;
  tooltip?: string;
  extra?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="toolbar-button relative overflow-hidden"
      style={{ width, minWidth: width ? Math.min(width, 160) : undefined, maxWidth: width }}
      data-open={open}
      disabled={disabled}
      onClick={onClick}
      onContextMenu={onContextMenu}
      data-tooltip={tooltip}
      data-tooltip-placement="bottom"
      aria-haspopup={dropdown ? "true" : undefined}
      aria-expanded={dropdown ? open : undefined}
    >
      <span className="flex-none opacity-90">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="toolbar-description truncate">{description}</span>
        <span className="toolbar-title">{title}</span>
      </span>
      {extra}
      {dropdown && <ChevronDown size={14} className="flex-none opacity-80" />}
      {progress && <span className="progress-indeterminate absolute bottom-0 left-0 h-[2px] w-2/5 bg-accent" />}
    </button>
  );
}

function BranchButton() {
  const foldout = useUi((s) => s.foldout);
  const setFoldout = useUi((s) => s.setFoldout);
  const status = useRepo((s) => s.status);
  const busy = useRepo((s) => s.busy);
  const prs = useRepo((s) => s.pullRequests);
  const width = 230;
  if (!status) {
    return <ToolbarButton width={width} icon={<GitBranch size={16} />} description="Current branch" title="…" disabled onClick={() => {}} />;
  }
  const op = status.operation.kind;
  const detached = !status.branch;
  const pr = status.branch ? prs.find((p) => p.headRef === status.branch) : undefined;
  let description: ReactNode = "Current branch";
  if (op === "rebase") description = "Rebase in progress";
  else if (op === "merge") description = "Merge in progress";
  else if (op === "cherryPick") description = "Cherry-pick in progress";
  else if (op === "revert") description = "Revert in progress";
  else if (detached) description = "Detached HEAD";
  const title = status.branch ?? status.headOid?.slice(0, 7) ?? (status.headOid === null ? "unborn" : "HEAD");
  return (
    <ToolbarButton
      width={width}
      icon={detached ? <CircleSlash size={16} /> : <GitBranch size={16} />}
      description={description}
      title={title}
      open={foldout === "branch"}
      dropdown
      progress={busy?.startsWith("Switch") || busy === "Create branch"}
      tooltip={status.branch ? `Current branch: ${status.branch}${status.upstream ? `\nTracking ${status.upstream}` : ""}` : undefined}
      extra={
        pr ? (
          <span className="flex flex-none items-center gap-0.5 rounded-full bg-white/15 px-1.5 text-[11px]" data-tooltip={`#${pr.number} ${pr.title}`}>
            <GitPullRequest size={11} />
            {pr.number}
          </span>
        ) : undefined
      }
      onClick={() => setFoldout(foldout === "branch" ? null : "branch")}
    />
  );
}

function SyncButton() {
  const status = useRepo((s) => s.status);
  const info = useRepo((s) => s.info);
  const busy = useRepo((s) => s.busy);
  const lastFetched = useRepo((s) => (s.path ? s.lastFetched[s.path] : undefined));
  if (!status || !info) {
    return <ToolbarButton width={230} icon={<RefreshCw size={16} />} description="" title="…" disabled onClick={() => {}} />;
  }
  const remote = defaultRemote(info);
  const syncing = busy === "Fetch" || busy === "Pull" || busy === "Push" || busy === "Publish branch";
  const fetched = lastFetched ? `Last fetched ${relativeTime(lastFetched)}` : "Never fetched";

  let icon = <RefreshCw size={16} className={syncing ? "animate-spin-slow" : ""} />;
  let title: ReactNode = `Fetch ${remote}`;
  let description: ReactNode = fetched;
  let counts: ReactNode = null;

  if (!remote) {
    icon = <CloudUpload size={16} />;
    title = "Publish repository";
    description = "Publish this repository to GitHub";
  } else if (!status.branch) {
    title = `Fetch ${remote}`;
  } else if (!status.upstream) {
    icon = <CloudUpload size={16} />;
    title = "Publish branch";
    description = `Publish this branch to ${remote}`;
  } else if (status.behind > 0) {
    icon = <ArrowDown size={16} />;
    title = `Pull ${remote}`;
    counts = (
      <span className="flex flex-none items-center gap-1 text-[11px]">
        {status.behind}
        <ArrowDown size={11} />
        {status.ahead > 0 && (
          <>
            {status.ahead}
            <ArrowUp size={11} />
          </>
        )}
      </span>
    );
  } else if (status.ahead > 0) {
    icon = <ArrowUp size={16} />;
    title = `Push ${remote}`;
    counts = (
      <span className="flex flex-none items-center gap-1 text-[11px]">
        {status.ahead}
        <ArrowUp size={11} />
      </span>
    );
  }
  if (syncing) description = busy === "Fetch" ? `Fetching ${remote}…` : busy === "Pull" ? `Pulling ${remote}…` : `Pushing to ${remote}…`;

  const menu = (e: React.MouseEvent) =>
    showContextMenu(e, [
      { label: `Fetch ${remote ?? ""}`, disabled: !remote || syncing, onClick: () => void actions.fetchRemote() },
      { label: "Fetch all remotes", disabled: !remote || syncing, onClick: () => void actions.fetchRemote(null) },
      { label: `Pull ${remote ?? ""}`, disabled: !status.upstream || syncing, onClick: () => void actions.pull() },
      { label: `Push ${remote ?? ""}`, disabled: !remote || !status.branch || syncing, onClick: () => void actions.push() },
      { separator: true },
      { label: "Force push…", danger: true, disabled: !status.upstream || syncing, onClick: () => void actions.push(true) },
    ]);

  return (
    <div className="flex">
      <ToolbarButton
        width={230}
        icon={icon}
        description={description}
        title={title}
        disabled={syncing || !!(busy && busy !== "Fetch")}
        progress={syncing}
        extra={counts}
        onClick={() => void actions.syncPrimary()}
        onContextMenu={menu}
      />
      <button
        type="button"
        className={clsx("toolbar-button !w-[26px] justify-center !px-0")}
        aria-label="More sync options"
        data-tooltip="More sync options"
        data-tooltip-placement="bottom"
        disabled={!remote}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          menu({ ...e, clientX: r.left, clientY: r.bottom, preventDefault: () => {}, stopPropagation: () => {} } as React.MouseEvent);
        }}
      >
        <ChevronDown size={14} />
      </button>
    </div>
  );
}

function PullRequestButton() {
  const status = useRepo((s) => s.status);
  const info = useRepo((s) => s.info);
  const prs = useRepo((s) => s.pullRequests);
  const branch = useCurrentBranch();
  if (!status?.branch || !info) return null;
  const origin = info.remotes.find((r) => r.name === "origin") ?? info.remotes[0];
  if (!origin?.hosted) return null;
  const pr = prs.find((p) => p.headRef === status.branch);
  const isDefault = ["main", "master", "trunk", "develop"].includes(status.branch);
  if (!pr && (isDefault || !branch?.upstream)) return null;
  return (
    <button
      type="button"
      className="toolbar-button !border-l !border-r-0 !border-l-black"
      onClick={() => (pr ? void actions.openUrl(pr.htmlUrl) : void openPullRequest())}
      data-tooltip={pr ? `Open pull request #${pr.number} in the browser` : "Create a pull request for this branch"}
      data-tooltip-placement="bottom"
    >
      <GitPullRequest size={16} />
      <span className="flex flex-col">
        <span className="toolbar-description">{pr ? `#${pr.number} ${pr.draft ? "· Draft" : ""}` : origin.hosted.kind === "gitLab" ? "Merge request" : "Pull request"}</span>
        <span className="toolbar-title">{pr ? "View pull request" : "Create pull request"}</span>
      </span>
    </button>
  );
}
