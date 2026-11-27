import { useState } from "react";
import { Dialog, Field } from "./Dialog";
import { openDialog } from "@/store/ui";

interface PromptProps {
  title: string;
  label: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  hint?: string;
  allowEmpty?: boolean;
  onResult: (v: string | null) => void;
  onClose: () => void;
}

function PromptDialog({ title, label, initial = "", placeholder, confirmLabel = "Save", hint, allowEmpty, onResult, onClose }: PromptProps) {
  const [value, setValue] = useState(initial);
  const done = (v: string | null) => {
    onResult(v);
    onClose();
  };
  return (
    <Dialog
      title={title}
      onClose={() => done(null)}
      onSubmit={() => (allowEmpty || value.trim()) && done(value.trim())}
      footer={
        <>
          <button type="button" className="btn" onClick={() => done(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!allowEmpty && !value.trim()}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <Field label={label} hint={hint}>
        <input className="input" value={value} placeholder={placeholder} autoFocus onChange={(e) => setValue(e.target.value)} />
      </Field>
    </Dialog>
  );
}

export function promptText(opts: Omit<PromptProps, "onResult" | "onClose">): Promise<string | null> {
  return new Promise((resolve) => openDialog(PromptDialog as never, { ...opts, onResult: resolve } as never));
}
