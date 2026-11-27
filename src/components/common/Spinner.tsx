import { Loader2 } from "lucide-react";
import clsx from "clsx";

export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={clsx("animate-spin", className)} aria-label="Loading" />;
}

export function ProgressBar({ percent, className }: { percent: number | null; className?: string }) {
  return (
    <div className={clsx("relative h-1 w-full overflow-hidden rounded-full bg-line", className)} role="progressbar" aria-valuenow={percent ?? undefined}>
      {percent === null ? (
        <div className="progress-indeterminate absolute inset-y-0 w-2/5 rounded-full bg-accent" />
      ) : (
        <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${percent}%` }} />
      )}
    </div>
  );
}

export function LoadingPane({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex h-full w-full items-center justify-center gap-2 text-fg-muted">
      <Spinner /> {label}
    </div>
  );
}
