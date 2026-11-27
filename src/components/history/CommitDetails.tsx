import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Copy, GitCommitHorizontal, History } from "lucide-react";
import clsx from "clsx";
import { useRepo } from "@/store/repo";
import { useApp } from "@/store/app";
import * as actions from "@/store/actions";
import { git } from "@/services/git";
import { useAsync } from "@/hooks/useAsync";
import { Avatar } from "@/components/common/Avatar";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadingPane } from "@/components/common/Spinner";
import { FileStatusIcon, kindFromLetter } from "@/components/common/FileStatusIcon";
import { showContextMenu } from "@/components/common/ContextMenu";
import { DiffPane, type ImageSources } from "@/components/diff/DiffPane";
import { fullDate, relativeTime } from "@/utils/time";
import { basename, dirname } from "@/utils/path";
import type { Commit, CommitFile } from "@/types";

export function CommitDetails() {
  const commits = useRepo((s) => s.commits);
  const selected = useRepo((s) => s.selectedCommit);
  const commit = commits.find((c) => c.sha === selected);
  if (!commit) {
    return (
      <EmptyState icon={<History size={40} />} title={commits.length === 0 ? "No history" : "No commit selected"}>
        {commits.length === 0 ? "This branch doesn't have any commits yet." : "Select a commit to see its changes."}
      </EmptyState>
    );
  }
  return <CommitView key={commit.sha} commit={commit} />;
}

function CommitView({ commit }: { commit: Commit }) {
  const repo = useRepo((s) => s.path)!;
  const info = useRepo((s) => s.info);
  const selectedFile = useRepo((s) => s.selectedCommitFile);
  const selectFile = useRepo((s) => s.selectCommitFile);
  const ignoreWs = useApp((s) => s.preferences?.diffIgnoreWhitespace ?? false);
  const [expanded, setExpanded] = useState(false);
  const [force, setForce] = useState(false);
  const files = useAsync(() => git.commitFiles(repo, commit.sha), [repo, commit.sha]);
  const remoteIsGitHub = info?.remotes.some((r) => r.hosted?.kind === "gitHub" || r.hosted?.kind === "gitHubEnterprise") ?? false;

  useEffect(() => {
    if (files.data && !selectedFile && files.data.length > 0) selectFile(files.data[0].path);
  }, [files.data, selectedFile, selectFile]);

  const file = files.data?.find((f) => f.path === selectedFile) ?? null;
  const diff = useAsync(
    () => (file ? git.commitDiff(repo, commit.sha, file.path, file.oldPath, { ignoreWhitespace: ignoreWs, force }) : Promise.resolve(null)),
    [repo, commit.sha, file?.path, ignoreWs, force],
  );

  const images = useMemo<ImageSources | undefined>(() => {
    if (!file) return undefined;
    const load = (rev: string, path: string) => async () => {
      const p = await git.blobPreview(repo, rev, path);
      return p.data ? `data:${p.mime};base64,${p.data}` : null;
    };
    const parent = commit.parents[0];
    return {
      before: file.status === "A" || !parent ? null : load(parent, file.oldPath ?? file.path),
      after: file.status === "D" ? null : load(commit.sha, file.path),
    };
  }, [repo, commit.sha, commit.parents, file]);

  const totals = (files.data ?? []).reduce((acc, f) => [acc[0] + (f.additions ?? 0), acc[1] + (f.deletions ?? 0)], [0, 0]);
  const coAuthored = commit.authorEmail !== commit.committerEmail;

  return (
    <div className="flex h-full flex-col">
      <div className="flex-none border-b border-line px-4 py-3">
        <div className="selectable mb-1 text-[14px] font-semibold leading-snug">{commit.summary}</div>
        {commit.body && (
          <div className="relative">
            <pre className={clsx("selectable whitespace-pre-wrap break-words font-sans text-fg-muted", !expanded && "max-h-[60px] overflow-hidden")}>{commit.body}</pre>
            {commit.body.split("\n").length > 3 && (
              <button type="button" className="btn-link mt-1 flex items-center gap-1 text-[11px]" onClick={() => setExpanded((e) => !e)}>
                {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />} {expanded ? "Show less" : "Show more"}
              </button>
            )}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-fg-muted">
          <span className="flex items-center gap-1.5">
            <Avatar name={commit.authorName} email={commit.authorEmail} size={16} remote={remoteIsGitHub} />
            <span className="text-fg" title={commit.authorEmail}>
              {commit.authorName}
            </span>
            {coAuthored && <span title={`Committed by ${commit.committerName} <${commit.committerEmail}>`}>(committed by {commit.committerName})</span>}
          </span>
          <span title={fullDate(commit.authorDate)}>{relativeTime(commit.authorDate)}</span>
          <button type="button" className="flex items-center gap-1 font-mono hover:text-fg" onClick={() => void actions.copyText(commit.sha, "Commit SHA copied")} data-tooltip="Copy full SHA">
            <GitCommitHorizontal size={13} /> {commit.shortSha} <Copy size={11} />
          </button>
          {commit.parents.length > 1 && <span>Merge commit ({commit.parents.length} parents)</span>}
          {files.data && (
            <span>
              {files.data.length} changed file{files.data.length === 1 ? "" : "s"} · <span className="text-st-new">+{totals[0]}</span>{" "}
              <span className="text-st-deleted">−{totals[1]}</span>
            </span>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="w-[280px] flex-none overflow-y-auto border-r border-line" role="listbox" aria-label="Changed files">
          {files.loading && <LoadingPane />}
          {files.error && <div className="p-3 text-danger">{files.error.message}</div>}
          {files.data?.length === 0 && <div className="p-4 text-center text-fg-muted">No files changed.</div>}
          {files.data?.map((f) => (
            <CommitFileRow key={f.path} file={f} selected={f.path === selectedFile} onSelect={() => selectFile(f.path)} commit={commit} />
          ))}
        </div>
        <div className="min-w-0 flex-1">
          {file && (
            <DiffPane
              path={file.path}
              diff={diff.data}
              loading={diff.loading}
              error={diff.error}
              onForce={() => setForce(true)}
              images={images}
              header={<span className="font-medium">{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</span>}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function CommitFileRow({ file, selected, onSelect, commit }: { file: CommitFile; selected: boolean; onSelect: () => void; commit: Commit }) {
  const dir = dirname(file.path);
  return (
    <div
      role="option"
      aria-selected={selected}
      data-selected={selected}
      className="list-row h-[29px] gap-2 px-3"
      onClick={onSelect}
      onContextMenu={(e) =>
        showContextMenu(e, [
          { label: "Copy file path", onClick: () => void actions.copyText(file.path, "Path copied") },
          { label: "Show in file manager", disabled: file.status === "D", onClick: () => void actions.showInFileManager(file.path) },
          { label: "Open in external editor", disabled: file.status === "D", onClick: () => void actions.openInEditor(file.path) },
          { separator: true },
          {
            label: "View file history",
            onClick: () => {
              useRepo.getState().setHistorySearch("");
              void actions.copyText(file.path, `Path copied: ${commit.shortSha}`);
            },
            hidden: true,
          },
        ])
      }
      tabIndex={-1}
    >
      <span className="min-w-0 flex-1 truncate" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
        {dir && <span className="muted-on-select text-fg-muted">{dir}/</span>}
        {basename(file.path)}
      </span>
      {file.additions !== null && (
        <span className="muted-on-select flex-none text-[10px] tabular-nums text-fg-muted">
          +{file.additions} −{file.deletions}
        </span>
      )}
      <FileStatusIcon kind={kindFromLetter(file.status)} />
    </div>
  );
}
