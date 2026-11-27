import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, TriangleAlert } from "lucide-react";
import clsx from "clsx";
import { Dialog, DialogError } from "@/components/common/Dialog";
import { LoadingPane } from "@/components/common/Spinner";
import { useRepo } from "@/store/repo";
import { git } from "@/services/git";
import { toAppError } from "@/services/ipc";
import * as actions from "@/store/actions";
import type { Commit, TodoAction } from "@/types";

interface Row {
  commit: Commit;
  action: TodoAction;
  message: string;
}

const ACTIONS: { value: TodoAction; label: string; hint: string }[] = [
  { value: "pick", label: "Keep", hint: "Keep the commit as it is" },
  { value: "reword", label: "Reword", hint: "Keep the changes, edit the message" },
  { value: "squash", label: "Squash", hint: "Combine into the commit above, merging messages" },
  { value: "fixup", label: "Fixup", hint: "Combine into the commit above, discarding this message" },
  { value: "drop", label: "Drop", hint: "Remove the commit and its changes" },
];

/**
 * Edit the history from `fromSha` up to HEAD: reorder, reword, squash, fixup
 * or drop commits. Rows are shown oldest first, the order git replays them.
 */
export function InteractiveRebaseDialog({ onClose, fromSha, preset }: { onClose: () => void; fromSha: string; preset?: { sha: string; action: TodoAction } }) {
  const repo = useRepo((s) => s.path)!;
  const status = useRepo((s) => s.status);
  const unpushed = useRepo((s) => s.unpushed);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    git
      .log(repo, { skip: 0, limit: 500 })
      .then((commits) => {
        const idx = commits.findIndex((c) => c.sha === fromSha);
        if (idx < 0) throw new Error("That commit is not in the current branch's recent history.");
        const range = commits.slice(0, idx + 1).reverse();
        if (range.some((c) => c.parents.length > 1)) throw new Error("History editing can't include merge commits. Choose a commit after the last merge.");
        setRows(
          range.map((c) => {
            const action = preset?.sha === c.sha ? preset.action : "pick";
            return { commit: c, action, message: c.body ? `${c.summary}\n\n${c.body}` : c.summary };
          }),
        );
      })
      .catch((e) => setError(toAppError(e).message));
  }, [repo, fromSha, preset]);

  const pushed = useMemo(() => !!status?.upstream && (rows ?? []).some((r) => !unpushed.has(r.commit.sha)), [rows, unpushed, status]);
  const changed = rows?.some((r) => r.action !== "pick") ?? false;
  const reordered = useMemo(() => {
    if (!rows) return false;
    const original = [...rows].sort((a, b) => a.commit.committerDate - b.commit.committerDate);
    return rows.some((r, i) => r.commit.sha !== original[i].commit.sha);
  }, [rows]);

  // A squash group's message lives on its first kept commit.
  const groupHasSquash = (i: number) => !!rows && rows[i].action !== "drop" && rows[i + 1] && ["squash", "fixup"].includes(rows[i + 1].action);
  const validation = useMemo(() => {
    if (!rows) return null;
    const firstKept = rows.find((r) => r.action !== "drop");
    if (!firstKept) return "At least one commit must be kept.";
    if (firstKept.action === "squash" || firstKept.action === "fixup") return "The first kept commit can't be squashed into anything.";
    for (let i = 0; i < rows.length; i++) {
      if ((rows[i].action === "squash" || rows[i].action === "fixup") && i > 0 && rows[i - 1].action === "drop" && !rows.slice(0, i).some((r) => r.action !== "drop")) {
        return "Squashed commits need a kept commit above them.";
      }
      if (rows[i].action === "reword" && !rows[i].message.trim()) return "Reworded commits need a message.";
    }
    return null;
  }, [rows]);

  const move = (i: number, delta: number) =>
    setRows((r) => {
      if (!r) return r;
      const next = [...r];
      const j = i + delta;
      if (j < 0 || j >= next.length) return r;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const update = (i: number, patch: Partial<Row>) => setRows((r) => r && r.map((row, k) => (k === i ? { ...row, ...patch } : row)));

  const submit = async () => {
    if (!rows || validation) return;
    setBusy(true);
    const items = rows.map((r, i) => {
      const squashLead = r.action === "pick" && groupHasSquash(i);
      const originalMessage = r.commit.body ? `${r.commit.summary}\n\n${r.commit.body}` : r.commit.summary;
      const messageChanged = r.message.trim() !== originalMessage.trim();
      return {
        sha: r.commit.sha,
        action: r.action,
        message: r.action === "reword" || (squashLead && messageChanged) ? r.message : null,
      };
    });
    const ok = await actions.rewriteHistory(items);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Dialog
      title="Edit history"
      onClose={onClose}
      busy={busy}
      width={720}
      bodyClassName="p-0"
      onSubmit={() => void submit()}
      footer={
        <>
          <span className="mr-auto text-[11px] text-fg-muted">Commits are replayed from top (oldest) to bottom (newest).</span>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !rows || !!validation || (!changed && !reordered)}>
            Rewrite history
          </button>
        </>
      }
    >
      <div className="p-4 pb-2">
        <DialogError error={error ?? validation} />
        {pushed && (
          <div className="banner banner-warning mb-2 flex items-start gap-2 text-[12px]">
            <TriangleAlert size={14} className="mt-0.5 flex-none" />
            Some of these commits have already been pushed. Rewriting them means you'll need to force push, and collaborators will have to reset their copies.
          </div>
        )}
      </div>
      {!rows && !error && <LoadingPane />}
      {rows && (
        <div className="max-h-[56vh] overflow-auto border-t border-line">
          {rows.map((r, i) => {
            const showMessage = r.action === "reword" || (r.action === "pick" && groupHasSquash(i));
            return (
              <div key={r.commit.sha} className={clsx("border-b border-line px-4 py-2", r.action === "drop" && "opacity-50", (r.action === "squash" || r.action === "fixup") && "pl-10")}>
                <div className="flex items-center gap-2">
                  <div className="flex flex-col">
                    <button type="button" className="rounded p-0.5 hover:bg-hover disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                      <ArrowUp size={12} />
                    </button>
                    <button type="button" className="rounded p-0.5 hover:bg-hover disabled:opacity-30" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                      <ArrowDown size={12} />
                    </button>
                  </div>
                  <select className="select w-[110px] flex-none" value={r.action} onChange={(e) => update(i, { action: e.target.value as TodoAction })} aria-label="Action">
                    {ACTIONS.map((a) => (
                      <option key={a.value} value={a.value} title={a.hint}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  <code className="flex-none text-[11px] text-fg-muted">{r.commit.shortSha}</code>
                  <span className={clsx("min-w-0 flex-1 truncate", r.action === "drop" && "line-through")} title={r.commit.summary}>
                    {r.commit.summary}
                  </span>
                  {!unpushed.has(r.commit.sha) && status?.upstream && <span className="flex-none text-[10px] text-fg-muted">pushed</span>}
                </div>
                {showMessage && (
                  <textarea
                    className="textarea mt-2 h-[70px] font-mono text-[12px]"
                    value={r.message}
                    onChange={(e) => update(i, { message: e.target.value })}
                    placeholder="Commit message"
                    aria-label="Commit message"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
