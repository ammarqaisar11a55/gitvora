import type { ReactNode } from "react";
import { Dialog } from "./Dialog";
import { openDialog } from "@/store/ui";

export interface Choice<T extends string> {
  value: T;
  label: string;
  description?: string;
  primary?: boolean;
  danger?: boolean;
}

interface ChoiceDialogProps<T extends string> {
  title: string;
  message: ReactNode;
  choices: Choice<T>[];
  onResult: (v: T | null) => void;
  onClose: () => void;
  /** Render choices as stacked option cards instead of footer buttons. */
  stacked?: boolean;
}

function ChoiceDialog<T extends string>({ title, message, choices, onResult, onClose, stacked }: ChoiceDialogProps<T>) {
  const pick = (v: T | null) => {
    onResult(v);
    onClose();
  };
  const primary = choices.find((c) => c.primary);
  return (
    <Dialog
      title={title}
      onClose={() => pick(null)}
      onSubmit={() => primary && pick(primary.value)}
      width={stacked ? 480 : 460}
      footer={
        stacked ? (
          <button type="button" className="btn" onClick={() => pick(null)}>
            Cancel
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => pick(null)}>
              Cancel
            </button>
            {choices.map((c) => (
              <button
                key={c.value}
                type={c.primary ? "submit" : "button"}
                className={c.danger ? "btn btn-danger" : c.primary ? "btn btn-primary" : "btn"}
                onClick={c.primary ? undefined : () => pick(c.value)}
              >
                {c.label}
              </button>
            ))}
          </>
        )
      }
    >
      <div className="selectable mb-1 whitespace-pre-wrap break-words leading-relaxed">{message}</div>
      {stacked && (
        <div className="mt-3 flex flex-col gap-2">
          {choices.map((c) => (
            <button
              key={c.value}
              type="button"
              autoFocus={c.primary}
              className="rounded-[6px] border border-line px-3 py-2 text-left hover:border-accent hover:bg-accent-subtle focus-visible:border-accent"
              onClick={() => pick(c.value)}
            >
              <div className={c.danger ? "font-semibold text-danger" : "font-semibold"}>{c.label}</div>
              {c.description && <div className="mt-0.5 text-fg-muted">{c.description}</div>}
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

export function chooseAction<T extends string>(opts: Omit<ChoiceDialogProps<T>, "onResult" | "onClose">): Promise<T | null> {
  return new Promise((resolve) => {
    openDialog(ChoiceDialog as never, { ...opts, onResult: resolve } as never);
  });
}
