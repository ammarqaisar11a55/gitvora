import { useEffect, useMemo, useState } from "react";
import { ArrowUp, CodeXml, ExternalLink, FolderOpen, GitMerge, Files, Archive } from "lucide-react";
import clsx from "clsx";
import { useRepo } from "@/store/repo";
import { useApp } from "@/store/app";
import * as actions from "@/store/actions";
import { git, type WorkingSide } from "@/services/git";
import { useAsync } from "@/hooks/useAsync";
import { DiffPane, type ImageSources } from "@/components/diff/DiffPane";
import { FileStatusIcon, statusLabel } from "@/components/common/FileStatusIcon";
import { EmptyState } from "@/components/common/EmptyState";
import { StashView } from "./StashView";
import type { FileChange, LineAction } from "@/types";
import { confirmAction } from "@/components/common/ConfirmDialog";
import { resolveShortcut, displayAccelerator } from "@/utils/shortcuts";

export function ChangesMain() {
  const status = useRepo((s) => s.status);
  const selected = useRepo((s) => s.selectedPaths);
  const selectedStash = useRepo((s) => s.selectedStash);
  const files = status?.files ?? [];
  const selectedFiles = files.filter((f) => selected.includes(f.path));

  if (selectedStash !== null) return <StashView />;
  if (files.length === 0) return <NoChanges />;
  if (selectedFiles.length === 0) {
    return (
      <EmptyState icon={<Files size={40} />} title={`${files.length} changed file${files.length === 1 ? "" : "s"}`}>
        Select a file to view its changes.
      </EmptyState>
    );
  }
  if (selectedFiles.length > 1) return <MultiSelection files={selectedFiles} />;
  return <FileChangeDiff key={selectedFiles[0].path} file={selectedFiles[0]} />;
}

function sideFor(f: FileChange, preferred: "unstaged" | "staged"): WorkingSide {
  if (f.kind === "untracked") return "untracked";
  if (f.kind === "conflicted") return "conflicted";
  if (f.staged && f.unstaged) return preferred;
  return f.staged ? "staged" : "unstaged";
}

function FileChangeDiff({ file }: { file: FileChange }) {
  const repo = useRepo((s) => s.path)!;
  const status = useRepo((s) => s.status);
  const preferred = useRepo((s) => s.changesSide);
  const setSide = useRepo((s) => s.setChangesSide);
  const ignoreWs = useApp((s) => s.preferences?.diffIgnoreWhitespace ?? false);
  const [force, setForce] = useState(false);
  const side = sideFor(file, preferred);
  // Reload whenever status is refreshed (after staging, on window focus, …).
  const statusKey = status;
  const { data, error, loading } = useAsync(
    () => git.workingDiff(repo, file.path, file.oldPath, side, { ignoreWhitespace: ignoreWs, force }),
    [repo, file.path, side, ignoreWs, force, statusKey],
  );

  const images = useMemo<ImageSources>(() => {
    const before = side === "untracked" || file.kind === "added" ? null : side === "staged" || side === "conflicted" ? "HEAD" : "index";
    const after = file.kind === "deleted" ? null : side === "staged" ? "index" : "worktree";
    const load = (source: string, path: string) => async () => {
      const p = await git.blobPreview(repo, source, path);
      return p.data ? `data:${p.mime};base64,${p.data}` : null;
    };
    return {
      before: before ? load(before, file.oldPath ?? file.path) : null,
      after: after ? load(after, file.path) : null,
    };
  }, [repo, file.path, file.oldPath, file.kind, side]);

  // Line selection for partial staging (cleared whenever the diff reloads).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => setSelected(new Set()), [data]);
  const busy = useRepo((s) => s.busy);
  const canSelect = !!data && !data.binary && !data.tooLarge && side !== "conflicted" && data.hunks.length > 0;
  const selection = canSelect
    ? {
        selected,
        onChange: (keys: string[], select: boolean) =>
          setSelected((prev) => {
            const next = new Set(prev);
            keys.forEach((k) => (select ? next.add(k) : next.delete(k)));
            return next;
          }),
      }
    : undefined;

  const applyLines = async (action: LineAction) => {
    if (!data || selected.size === 0) return;
    const lines = [...selected].map((k) => k.split(":").map(Number) as [number, number]);
    if (action === "discard") {
      const { ok } = await confirmAction({
        title: "Discard selected lines",
        message: `Discard ${selected.size} selected line${selected.size === 1 ? "" : "s"} in “${file.path}”? This cannot be undone.`,
        confirmLabel: "Discard lines",
        danger: true,
      });
      if (!ok) return;
    }
    await actions.run(
      action === "stage" ? "Stage lines" : action === "unstage" ? "Unstage lines" : "Discard lines",
      (r) =>
        git.applyLines(r, {
          path: file.path,
          oldPath: file.oldPath,
          kind: file.kind,
          action,
          hunkHeaders: data.hunks.map((h) => h.header),
          lines,
          ignoreWhitespace: ignoreWs,
        }),
    );
  };

  const n = selected.size;
  const selectionBar =
    n > 0 ? (
      <>
        <span className="font-semibold">
          {n} line{n === 1 ? "" : "s"} selected
        </span>
        {side === "staged" ? (
          <button type="button" className="btn btn-primary h-[24px]" disabled={!!busy} onClick={() => void applyLines("unstage")}>
            Unstage lines
          </button>
        ) : (
          <button type="button" className="btn btn-primary h-[24px]" disabled={!!busy} onClick={() => void applyLines("stage")}>
            Stage lines
          </button>
        )}
        {side === "unstaged" && (
          <button type="button" className="btn h-[24px]" disabled={!!busy} onClick={() => void applyLines("discard")}>
            Discard lines…
          </button>
        )}
        <button type="button" className="btn h-[24px]" onClick={() => setSelected(new Set())}>
          Clear
        </button>
      </>
    ) : null;

  const conflicted = file.kind === "conflicted";
  return (
    <div className="flex h-full flex-col">
      {conflicted && <ConflictBar file={file} />}
      <div className="min-h-0 flex-1">
        <DiffPane
          path={file.path}
          diff={data}
          loading={loading}
          error={error}
          onForce={() => setForce(true)}
          images={images}
          selection={selection}
          selectionBar={selectionBar}
          header={
            <span className="flex items-center gap-2">
              <FileStatusIcon kind={file.kind} />
              <span className="truncate font-medium" title={file.path}>
                {file.oldPath && file.kind === "renamed" ? `${file.oldPath} → ${file.path}` : file.path}
              </span>
              {file.staged && file.unstaged && (
                <span className="ml-1 inline-flex overflow-hidden rounded border border-line-strong text-[11px]" role="radiogroup" aria-label="Diff side">
                  {(["unstaged", "staged"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={side === s}
                      className={clsx("px-2", side === s ? "bg-active text-active-fg" : "hover:bg-hover")}
                      onClick={() => setSide(s)}
                    >
                      {s === "unstaged" ? "Unstaged" : "Staged"}
                    </button>
                  ))}
                </span>
              )}
              {!(file.staged && file.unstaged) && file.kind !== "conflicted" && (
                <span className="text-[11px] text-fg-muted">{file.staged ? "Staged" : "Not staged"}</span>
              )}
              {canSelect && n === 0 && <span className="hidden text-[11px] text-fg-subtle lg:inline">· click line numbers to select lines</span>}
            </span>
          }
        />
      </div>
    </div>
  );
}

function ConflictBar({ file }: { file: FileChange }) {
  const busy = useRepo((s) => s.busy);
  const labels: Record<string, string> = {
    UU: "Both modified",
    AA: "Both added",
    DD: "Both deleted",
    AU: "Added by us",
    UA: "Added by them",
    DU: "Deleted by us",
    UD: "Deleted by them",
  };
  return (
    <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line bg-warning-subtle px-3 py-2">
      <GitMerge size={14} className="text-st-conflicted" />
      <span className="font-semibold">Conflict</span>
      <span className="text-fg-muted">{labels[file.conflict ?? ""] ?? file.conflict}</span>
      <div className="ml-auto flex flex-wrap gap-2">
        <button type="button" className="btn h-[22px]" disabled={!!busy} onClick={() => void actions.openMergeTool(file.path)}>
          Open in merge tool
        </button>
        <button type="button" className="btn h-[22px]" disabled={!!busy} onClick={() => void actions.openInEditor(file.path)}>
          Open in editor
        </button>
        <button type="button" className="btn h-[22px]" disabled={!!busy} onClick={() => void actions.takeConflictSide(file.path, "ours")}>
          Use ours
        </button>
        <button type="button" className="btn h-[22px]" disabled={!!busy} onClick={() => void actions.takeConflictSide(file.path, "theirs")}>
          Use theirs
        </button>
        <button type="button" className="btn btn-primary h-[22px]" disabled={!!busy} onClick={() => void actions.markResolved([file.path])}>
          Mark as resolved
        </button>
      </div>
    </div>
  );
}

function MultiSelection({ files }: { files: FileChange[] }) {
  const staged = files.filter((f) => f.staged && !f.unstaged).length;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
      <Files size={40} className="text-fg-subtle" />
      <div className="text-[14px] font-semibold">{files.length} files selected</div>
      <div className="max-h-[40vh] w-full max-w-md overflow-auto rounded-[6px] border border-line">
        {files.map((f) => (
          <div key={f.path} className="flex items-center gap-2 border-b border-line px-3 py-1 last:border-b-0">
            <span className="min-w-0 flex-1 truncate">{f.path}</span>
            <span className="text-[11px] text-fg-muted">{statusLabel(f.kind)}</span>
            <FileStatusIcon kind={f.kind} />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn" disabled={staged === files.length} onClick={() => void actions.stage(files.map((f) => f.path))}>
          Stage selected
        </button>
        <button type="button" className="btn" disabled={!files.some((f) => f.staged)} onClick={() => void actions.unstage(files.map((f) => f.path))}>
          Unstage selected
        </button>
        <button type="button" className="btn btn-danger" onClick={() => void actions.discard(files)}>
          Discard selected…
        </button>
      </div>
    </div>
  );
}

function Suggestion({ icon, title, description, action, onClick, shortcut }: { icon: React.ReactNode; title: string; description: string; action: string; onClick: () => void; shortcut?: string }) {
  return (
    <div className="flex items-center gap-4 border-b border-line px-4 py-3 last:border-b-0">
      <div className="text-fg-muted">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{title}</div>
        <div className="text-fg-muted">
          {description}
          {shortcut && (
            <>
              {" "}
              <span className="kbd">{displayAccelerator(shortcut)}</span>
            </>
          )}
        </div>
      </div>
      <button type="button" className="btn flex-none" onClick={onClick}>
        {action}
      </button>
    </div>
  );
}

function NoChanges() {
  const status = useRepo((s) => s.status);
  const info = useRepo((s) => s.info);
  const stashes = useRepo((s) => s.stashes);
  const shortcuts = useApp((s) => s.preferences?.shortcuts ?? {});
  const origin = info?.remotes.find((r) => r.name === "origin") ?? info?.remotes[0];
  const sc = (id: string) => resolveShortcut(id, shortcuts);
  return (
    <div className="flex h-full overflow-auto">
      <div className="m-auto w-full max-w-[620px] p-8">
        <h2 className="mb-1 text-[20px] font-light">No local changes</h2>
        <p className="mb-6 text-fg-muted">There are no uncommitted changes in this repository. Here are some friendly suggestions for what to do next.</p>
        <div className="overflow-hidden rounded-[6px] border border-line bg-bg">
          {status?.branch && status.upstream && status.ahead > 0 && (
            <Suggestion
              icon={<ArrowUp size={22} />}
              title={`Push ${status.ahead} commit${status.ahead === 1 ? "" : "s"} to ${status.upstream.split("/")[0]}`}
              description="You have local commits that haven't been pushed to the remote yet."
              action="Push"
              shortcut={sc("repository.push")}
              onClick={() => void actions.push()}
            />
          )}
          {status?.branch && !status.upstream && origin && (
            <Suggestion
              icon={<ArrowUp size={22} />}
              title="Publish your branch"
              description={`The current branch (${status.branch}) hasn't been published to ${origin.name} yet.`}
              action="Publish branch"
              onClick={() => void actions.push()}
            />
          )}
          {stashes.length > 0 && (
            <Suggestion
              icon={<Archive size={22} />}
              title="Restore stashed changes"
              description={`You have ${stashes.length} stash${stashes.length === 1 ? "" : "es"}.`}
              action="View stashes"
              onClick={() => useRepo.getState().selectStash(0)}
            />
          )}
          <Suggestion
            icon={<CodeXml size={22} />}
            title="Open the repository in your external editor"
            description="Select your editor in Settings."
            action="Open in editor"
            shortcut={sc("repository.openEditor")}
            onClick={() => void actions.openInEditor()}
          />
          <Suggestion
            icon={<FolderOpen size={22} />}
            title="View the files of your repository in the file manager"
            description="Repository menu or"
            action="Show in file manager"
            shortcut={sc("repository.openFolder")}
            onClick={() => void actions.showInFileManager()}
          />
          {origin?.hosted && (
            <Suggestion
              icon={<ExternalLink size={22} />}
              title={`Open the repository page on ${origin.hosted.host}`}
              description="Repository menu or"
              action="View on remote"
              shortcut={sc("repository.openRemote")}
              onClick={() => void actions.openUrl(origin.hosted!.webUrl)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
