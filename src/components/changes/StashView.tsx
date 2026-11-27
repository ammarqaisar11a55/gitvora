import { useEffect, useState } from "react";
import { Archive } from "lucide-react";
import clsx from "clsx";
import { useRepo } from "@/store/repo";
import * as actions from "@/store/actions";
import { git } from "@/services/git";
import { useAsync } from "@/hooks/useAsync";
import { DiffPane } from "@/components/diff/DiffPane";
import { FileStatusIcon, kindFromLetter } from "@/components/common/FileStatusIcon";
import { LoadingPane } from "@/components/common/Spinner";
import { EmptyState } from "@/components/common/EmptyState";
import { relativeTime } from "@/utils/time";

/** Browse stash entries: list, files and per-file diffs, with restore / discard. */
export function StashView() {
  const repo = useRepo((s) => s.path)!;
  const stashes = useRepo((s) => s.stashes);
  const index = useRepo((s) => s.selectedStash) ?? 0;
  const select = useRepo((s) => s.selectStash);
  const busy = useRepo((s) => s.busy);
  const stash = stashes[index];
  const files = useAsync(() => (stash ? git.stashFiles(repo, stash.index) : Promise.resolve([])), [repo, stash?.sha]);
  const [file, setFile] = useState<string | null>(null);

  useEffect(() => {
    setFile(files.data?.[0]?.path ?? null);
  }, [files.data]);

  const diff = useAsync(() => (stash && file ? git.stashDiff(repo, stash.index, file) : Promise.resolve(null)), [repo, stash?.sha, file]);

  if (!stash) return <EmptyState title="No stashes" />;
  const label = stash.message.replace(/^On [^:]+: /, "").replace(/^gitvora-autostash:.*/, "Changes stashed when switching branches");

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-3">
        <Archive size={18} className="text-fg-muted" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{label}</div>
          <div className="text-[11px] text-fg-muted">
            {stash.name} · {stash.branch ? `on ${stash.branch} · ` : ""}
            {relativeTime(stash.date)}
          </div>
        </div>
        {stashes.length > 1 && (
          <select className="select w-[200px]" value={index} onChange={(e) => select(Number(e.target.value))} aria-label="Choose stash">
            {stashes.map((s) => (
              <option key={s.sha} value={s.index}>
                {s.name} — {s.message.slice(0, 40)}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => void actions.applyStash(stash.index, true)}>
          Restore
        </button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => void actions.applyStash(stash.index, false)} data-tooltip="Apply the changes but keep the stash">
          Apply
        </button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => void actions.dropStash(stash.index)}>
          Discard
        </button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="w-[260px] flex-none overflow-y-auto border-r border-line">
          {files.loading && !files.data && <LoadingPane />}
          {files.data?.map((f) => (
            <div
              key={f.path}
              className={clsx("list-row h-[29px] gap-2 px-3", file === f.path && "!bg-selected")}
              data-selected={file === f.path}
              onClick={() => setFile(f.path)}
            >
              <span className="min-w-0 flex-1 truncate" title={f.path}>
                {f.path}
              </span>
              <FileStatusIcon kind={kindFromLetter(f.status)} />
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          {file ? <DiffPane path={file} diff={diff.data} loading={diff.loading} error={diff.error} header={<span className="font-medium">{file}</span>} /> : null}
        </div>
      </div>
    </div>
  );
}
