import { useState, type ReactNode } from "react";
import { Dialog } from "./Dialog";
import { Checkbox } from "./Checkbox";
import { openDialog } from "@/store/ui";

interface ConfirmProps {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** Optional "Don't ask again" checkbox label. */
  dontAskLabel?: string;
  onResult: (ok: boolean, dontAsk: boolean) => void;
  onClose: () => void;
}

function ConfirmDialog({ title, message, confirmLabel = "OK", cancelLabel = "Cancel", danger, dontAskLabel, onResult, onClose }: ConfirmProps) {
  const [dontAsk, setDontAsk] = useState(false);
  const finish = (ok: boolean) => {
    onResult(ok, dontAsk);
    onClose();
  };
  return (
    <Dialog
      title={title}
      type={danger ? "warning" : "normal"}
      onClose={() => finish(false)}
      onSubmit={() => finish(true)}
      footer={
        <>
          {dontAskLabel && (
            <div className="mr-auto">
              <Checkbox checked={dontAsk} onChange={setDontAsk} label={dontAskLabel} />
            </div>
          )}
          <button type="button" className="btn" onClick={() => finish(false)}>
            {cancelLabel}
          </button>
          <button type="submit" className={danger ? "btn btn-danger" : "btn btn-primary"} autoFocus>
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="selectable leading-relaxed">{message}</div>
    </Dialog>
  );
}

/** Ask the user to confirm. Resolves to `{ ok, dontAsk }`. */
export function confirmAction(opts: Omit<ConfirmProps, "onResult" | "onClose">): Promise<{ ok: boolean; dontAsk: boolean }> {
  return new Promise((resolve) => {
    openDialog(ConfirmDialog as never, { ...opts, onResult: (ok: boolean, dontAsk: boolean) => resolve({ ok, dontAsk }) } as never);
  });
}
