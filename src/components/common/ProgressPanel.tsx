import { X } from "lucide-react";
import { useUi } from "@/store/ui";
import { repositories } from "@/services/git";
import { ProgressBar } from "./Spinner";

/** Bottom-left stack showing long-running git operations with cancel buttons. */
export function ProgressPanel() {
  const progress = useUi((s) => s.progress);
  const entries = Object.values(progress);
  if (entries.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 left-4 z-[80] flex w-[320px] flex-col gap-2">
      {entries.map((p) => (
        <div key={p.opId} className="toast-in pointer-events-auto rounded-[6px] border border-line bg-bg p-3" style={{ boxShadow: "0 6px 24px var(--c-shadow)" }}>
          <div className="mb-1.5 flex items-center gap-2">
            <span className="flex-1 truncate font-semibold">{p.title}</span>
            {p.percent !== null && <span className="text-fg-muted tabular-nums">{p.percent}%</span>}
            {p.cancellable && (
              <button
                type="button"
                className="rounded p-0.5 text-fg-muted hover:bg-hover"
                data-tooltip="Cancel"
                aria-label="Cancel operation"
                onClick={() => void repositories.cancel(p.opId)}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <ProgressBar percent={p.percent} />
          <div className="mt-1 truncate text-[11px] text-fg-muted">{p.text || "Starting…"}</div>
        </div>
      ))}
    </div>
  );
}
