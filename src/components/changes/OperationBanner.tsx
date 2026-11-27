import { TriangleAlert, CircleCheck } from "lucide-react";
import { useRepo } from "@/store/repo";
import * as actions from "@/store/actions";

const NAMES: Record<string, string> = { merge: "Merge", rebase: "Rebase", cherryPick: "Cherry-pick", revert: "Revert" };

/** Shown above the changes list while a merge / rebase / cherry-pick / revert is in progress. */
export function OperationBanner() {
  const status = useRepo((s) => s.status);
  const busy = useRepo((s) => s.busy);
  if (!status || status.operation.kind === "none") return null;
  const op = status.operation;
  const conflicts = status.files.filter((f) => f.kind === "conflicted").length;
  const name = NAMES[op.kind] ?? op.kind;
  return (
    <div className="flex-none border-b border-line bg-warning-subtle px-3 py-2">
      <div className="flex items-start gap-2">
        {conflicts > 0 ? <TriangleAlert size={15} className="mt-0.5 flex-none text-warning" /> : <CircleCheck size={15} className="mt-0.5 flex-none text-success" />}
        <div className="min-w-0 flex-1">
          <div className="font-semibold">
            {name} in progress
            {op.kind === "merge" && op.mergeHeadName && <> — merging {op.mergeHeadName}</>}
            {op.kind === "rebase" && op.rebaseStep && (
              <>
                {" "}
                ({op.rebaseStep[0]}/{op.rebaseStep[1]})
              </>
            )}
          </div>
          <div className="text-[11px] text-fg-muted">
            {conflicts > 0
              ? `${conflicts} conflicted file${conflicts === 1 ? "" : "s"}. Resolve them (right-click a file for options), then continue.`
              : op.kind === "merge"
                ? "All conflicts resolved. Commit to finish the merge."
                : "All conflicts resolved. Continue to finish."}
          </div>
          <div className="mt-2 flex gap-2">
            {op.kind !== "merge" && (
              <button type="button" className="btn btn-primary h-[22px]" disabled={conflicts > 0 || !!busy} onClick={() => void actions.sequencer("continue")}>
                Continue {name.toLowerCase()}
              </button>
            )}
            {op.kind === "rebase" && (
              <button type="button" className="btn h-[22px]" disabled={!!busy} onClick={() => void actions.sequencer("skip")}>
                Skip commit
              </button>
            )}
            <button type="button" className="btn h-[22px]" disabled={!!busy} onClick={() => void actions.sequencer("abort")}>
              Abort {name.toLowerCase()}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
