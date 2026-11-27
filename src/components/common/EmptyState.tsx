import type { ReactNode } from "react";
import clsx from "clsx";

export function EmptyState({
  icon,
  title,
  children,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("flex h-full w-full flex-col items-center justify-center p-6 text-center", className)}>
      {icon && <div className="mb-3 text-fg-subtle">{icon}</div>}
      <div className="text-[14px] font-semibold">{title}</div>
      {children && <div className="mt-2 max-w-md text-fg-muted">{children}</div>}
    </div>
  );
}
