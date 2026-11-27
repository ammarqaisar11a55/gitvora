import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import clsx from "clsx";

interface DialogProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  /** Prevent closing (e.g. while an operation runs). */
  busy?: boolean;
  onSubmit?: () => void;
  className?: string;
  bodyClassName?: string;
  type?: "normal" | "warning" | "error";
}

/** Modal dialog in the GitHub Desktop style: header, padded body, right-aligned footer. */
export function Dialog({ title, onClose, children, footer, width = 450, busy, onSubmit, className, bodyClassName, type = "normal" }: DialogProps) {
  const titleId = useId();
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // Focus the first input or the primary button.
    const el = ref.current?.querySelector<HTMLElement>("[autofocus], input:not([type=checkbox]):not([disabled]), textarea, select, .btn-primary");
    el?.focus();
    return () => prev?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[8vh]"
      style={{ background: "var(--c-overlay)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={clsx("pop-in flex max-h-[84vh] max-w-[94vw] flex-col overflow-hidden rounded-[6px] bg-bg shadow-2xl", className)}
        style={{ width, boxShadow: "0 8px 40px var(--c-shadow)" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onSubmit?.();
        }}
      >
        <header className="flex h-10 flex-none items-center border-b border-line pl-4 pr-2">
          <h1
            id={titleId}
            className={clsx("flex-1 truncate text-[14px] font-semibold", type === "error" && "text-danger", type === "warning" && "text-warning")}
          >
            {title}
          </h1>
          <button type="button" className="btn btn-icon" onClick={onClose} disabled={busy} title="Close" aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <div className={clsx("min-h-0 flex-1 overflow-auto p-4", bodyClassName)}>{children}</div>
        {footer && <footer className="flex flex-none items-center justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer>}
      </form>
    </div>
  );
}

export function DialogError({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return <div className="banner banner-error mb-3 selectable whitespace-pre-wrap break-words">{error}</div>;
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx("mb-3 block", className)}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint mt-1 block">{hint}</span>}
    </label>
  );
}
