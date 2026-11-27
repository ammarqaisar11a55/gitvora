import { useRepo } from "@/store/repo";
import { Dialog } from "@/components/common/Dialog";
import { relativeTime } from "@/utils/time";
import * as actions from "@/store/actions";
import { switchTab } from "@/store/commands";

/** Quick list of stashes (Repository › View stashes). */
export function StashDialog({ onClose }: { onClose: () => void }) {
  const stashes = useRepo((s) => s.stashes);
  const busy = useRepo((s) => s.busy);
  return (
    <Dialog title="Stashes" onClose={onClose} width={560} bodyClassName="p-0" footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      {stashes.length === 0 ? (
        <div className="p-6 text-center text-fg-muted">There are no stashed changes in this repository.</div>
      ) : (
        stashes.map((s) => (
          <div key={s.sha} className="flex items-center gap-3 border-b border-line px-4 py-2 last:border-b-0">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{s.message}</div>
              <div className="text-[11px] text-fg-muted">
                {s.name} · {relativeTime(s.date)}
              </div>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClose();
                switchTab("changes");
                useRepo.getState().selectStash(s.index);
              }}
            >
              View
            </button>
            <button type="button" className="btn" disabled={!!busy} onClick={() => void actions.applyStash(s.index, true)}>
              Restore
            </button>
            <button type="button" className="btn" disabled={!!busy} onClick={() => void actions.dropStash(s.index)}>
              Discard
            </button>
          </div>
        ))
      )}
    </Dialog>
  );
}
