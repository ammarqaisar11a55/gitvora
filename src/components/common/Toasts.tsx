import { useState } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import clsx from "clsx";
import { useUi } from "@/store/ui";

const ICONS = {
  success: <CircleCheck size={16} className="text-success" />,
  error: <CircleAlert size={16} className="text-danger" />,
  warning: <TriangleAlert size={16} className="text-warning" />,
  info: <Info size={16} className="text-accent" />,
};

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-[380px] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
      ))}
    </div>
  );
}

function ToastCard({ toast, onDismiss }: { toast: ReturnType<typeof useUi.getState>["toasts"][number]; onDismiss: () => void }) {
  const [showDetail, setShowDetail] = useState(false);
  return (
    <div
      role={toast.kind === "error" ? "alert" : "status"}
      className={clsx("toast-in pointer-events-auto rounded-[6px] border bg-bg p-3 shadow-xl", toast.kind === "error" ? "border-danger-line" : "border-line")}
      style={{ boxShadow: "0 6px 24px var(--c-shadow)" }}
    >
      <div className="flex items-start gap-2">
        <span className="mt-[1px]">{ICONS[toast.kind]}</span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{toast.title}</div>
          {toast.message && <div className="selectable mt-0.5 break-words text-fg-muted">{toast.message}</div>}
          {toast.detail && (
            <button type="button" className="btn-link mt-1 text-[11px]" onClick={() => setShowDetail((v) => !v)}>
              {showDetail ? "Hide details" : "Show details"}
            </button>
          )}
          {showDetail && toast.detail && (
            <pre className="selectable mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-bg-alt p-2 font-mono text-[11px]">
              {toast.detail}
            </pre>
          )}
          {toast.actions && toast.actions.length > 0 && (
            <div className="mt-2 flex gap-2">
              {toast.actions.map((a) => (
                <button
                  key={a.label}
                  type="button"
                  className="btn"
                  onClick={() => {
                    onDismiss();
                    a.run();
                  }}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <button type="button" className="rounded p-0.5 text-fg-muted hover:bg-hover" onClick={onDismiss} aria-label="Dismiss notification">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
