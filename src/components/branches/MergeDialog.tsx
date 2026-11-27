import { useEffect, useMemo, useState } from "react";
import { GitBranch, Cloud } from "lucide-react";
import { Dialog } from "@/components/common/Dialog";
import { FilterList } from "@/components/common/FilterList";
import { useRepo } from "@/store/repo";
import { git } from "@/services/git";
import * as actions from "@/store/actions";
import type { Branch } from "@/types";

export function MergeDialog({ onClose, squash: initialSquash, mode = "merge" }: { onClose: () => void; squash?: boolean; mode?: "merge" | "rebase" }) {
  const rebase = mode === "rebase";
  const repo = useRepo((s) => s.path)!;
  const branches = useRepo((s) => s.branches);
  const status = useRepo((s) => s.status);
  const current = status?.branch ?? "HEAD";
  const [selected, setSelected] = useState<Branch | null>(null);
  const [squash, setSquash] = useState(!!initialSquash);
  const [counts, setCounts] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);

  const groups = useMemo(
    () => [
      { id: "local", label: "Local branches", items: branches.filter((b) => !b.isRemote && !b.isCurrent) },
      { id: "remote", label: "Remote branches", items: branches.filter((b) => b.isRemote) },
    ],
    [branches],
  );

  useEffect(() => {
    setCounts(null);
    if (!selected) return;
    git.aheadBehind(repo, "HEAD", selected.name).then(setCounts).catch(() => setCounts(null));
  }, [repo, selected]);

  const incoming = counts?.[1] ?? 0;
  const outgoing = counts?.[0] ?? 0;
  return (
    <Dialog
      title={rebase ? <>Rebase <code>{current}</code></> : <>{squash ? "Squash and merge" : "Merge"} into <code>{current}</code></>}
      onClose={onClose}
      width={480}
      busy={busy}
      bodyClassName="flex h-[380px] flex-col p-0"
      onSubmit={async () => {
        if (!selected || incoming === 0) return;
        setBusy(true);
        onClose();
        if (rebase) await actions.rebaseOnto(selected.name);
        else await actions.mergeBranch(selected.name, squash);
      }}
      footer={
        <>
          {!rebase && (
            <label className="mr-auto flex items-center gap-2">
              <input type="checkbox" checked={squash} onChange={(e) => setSquash(e.target.checked)} className="accent-[var(--c-accent)]" />
              Squash commits
            </label>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!selected || busy || incoming === 0}>
            {!selected ? "Choose a branch" : rebase ? `Rebase ${current} onto ${selected.name}` : `${squash ? "Squash and merge" : "Merge"} ${selected.name} into ${current}`}
          </button>
        </>
      }
    >
      <FilterList<Branch>
        groups={groups}
        getKey={(b) => b.refName}
        getText={(b) => b.name}
        selectedKey={selected?.refName}
        placeholder="Filter branches"
        onSelect={setSelected}
        renderItem={(b, isSel) => (
          <div className="flex min-w-0 flex-1 items-center gap-2 py-1">
            {b.isRemote ? <Cloud size={13} className="flex-none opacity-70" /> : <GitBranch size={13} className="flex-none opacity-70" />}
            <span className={isSel ? "truncate font-semibold" : "truncate"}>{b.name}</span>
            {isSel && <span className="ml-auto">✓</span>}
          </div>
        )}
        footer={
          selected && (
            <div className="flex-none border-t border-line px-3 py-2 text-[12px]">
              {counts === null
                ? "Checking…"
                : incoming === 0
                  ? `This branch is already up to date with ${selected.name}.`
                  : rebase
                    ? `This will replay ${outgoing} commit${outgoing === 1 ? "" : "s"} from ${current} on top of ${incoming} new commit${incoming === 1 ? "" : "s"} from ${selected.name}. Rewritten commits that were already pushed will need a force push.`
                    : `This will ${squash ? "squash" : "merge"} ${incoming} commit${incoming === 1 ? "" : "s"} from ${selected.name} into ${current}.`}
            </div>
          )
        }
      />
    </Dialog>
  );
}
