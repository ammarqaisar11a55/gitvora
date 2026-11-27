import { useState } from "react";
import { FolderGit2, Plus, Trash2, ExternalLink } from "lucide-react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { confirmAction } from "@/components/common/ConfirmDialog";
import { useRepo } from "@/store/repo";
import { toast } from "@/store/ui";
import { git } from "@/services/git";
import { pickFolder } from "@/services/filesystem";
import { toAppError } from "@/services/ipc";
import { useAsync } from "@/hooks/useAsync";
import { addRepositoryAtPath } from "@/store/actions";
import { isValidBranchName, sanitizeBranchName } from "@/utils/refs";
import { tildify, joinPath, dirname } from "@/utils/path";

export function WorktreesDialog({ onClose }: { onClose: () => void }) {
  const repo = useRepo((s) => s.path)!;
  const list = useAsync(() => git.worktrees(repo), [repo]);
  const [adding, setAdding] = useState(false);
  const [path, setPath] = useState("");
  const [branch, setBranch] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    setError(null);
    try {
      await git.addWorktree(repo, path, { newBranch: branch });
      toast({ kind: "success", title: "Worktree created" });
      setAdding(false);
      list.reload();
    } catch (e) {
      setError(toAppError(e).message);
    }
  };

  return (
    <Dialog
      title="Worktrees"
      onClose={onClose}
      width={600}
      footer={
        <>
          <button
            type="button"
            className="btn mr-auto"
            onClick={async () => {
              await git.pruneWorktrees(repo).catch(() => {});
              list.reload();
            }}
            data-tooltip="Remove records of worktrees whose folders were deleted"
          >
            Prune
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <DialogError error={error ?? list.error?.message} />
      <p className="mb-3 text-fg-muted">Worktrees let you check out several branches of this repository at once, each in its own folder.</p>
      {list.data?.map((w) => (
        <div key={w.path} className="mb-2 flex items-center gap-2 rounded-[6px] border border-line px-3 py-2">
          <FolderGit2 size={16} className="flex-none text-fg-muted" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium" title={w.path}>
              {tildify(w.path)} {w.isMain && <span className="text-[11px] text-fg-muted">(main worktree)</span>}
            </div>
            <div className="text-[11px] text-fg-muted">
              {w.branch ?? (w.detached ? `detached at ${w.head?.slice(0, 7)}` : "")} {w.locked && "· locked"} {w.prunable && "· missing"}
            </div>
          </div>
          {w.path !== repo && !w.prunable && (
            <button type="button" className="btn h-[22px]" onClick={() => void addRepositoryAtPath(w.path).then((ok) => ok && onClose())}>
              <ExternalLink size={12} /> Open
            </button>
          )}
          {!w.isMain && (
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Remove worktree"
              data-tooltip="Remove worktree"
              onClick={async () => {
                const { ok } = await confirmAction({
                  title: "Remove worktree",
                  message: `Remove the worktree at ${w.path}? Its folder is deleted. Uncommitted changes in it would be lost, so Git refuses if there are any.`,
                  confirmLabel: "Remove",
                  danger: true,
                });
                if (!ok) return;
                try {
                  await git.removeWorktree(repo, w.path, false);
                  list.reload();
                } catch (e) {
                  setError(toAppError(e).message);
                }
              }}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      ))}
      {adding ? (
        <div className="mt-3 rounded-[6px] border border-line p-3">
          <Field label="New branch">
            <input
              className="input"
              value={branch}
              autoFocus
              onChange={(e) => {
                const b = sanitizeBranchName(e.target.value);
                setBranch(b);
                if (!path || path.startsWith(joinPath(dirname(repo), ""))) setPath(joinPath(dirname(repo), `${repo.split("/").pop()}-${b.replace(/\//g, "-")}`));
              }}
            />
          </Field>
          <Field label="Folder">
            <div className="flex gap-2">
              <input className="input flex-1" value={path} onChange={(e) => setPath(e.target.value)} />
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const p = await pickFolder("Choose a parent folder", dirname(repo));
                  if (p) setPath(joinPath(p, `${repo.split("/").pop()}-${branch.replace(/\//g, "-")}`));
                }}
              >
                Choose…
              </button>
            </div>
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!isValidBranchName(branch) || !path} onClick={() => void add()}>
              Create worktree
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn mt-2" onClick={() => setAdding(true)}>
          <Plus size={13} /> New worktree
        </button>
      )}
    </Dialog>
  );
}
