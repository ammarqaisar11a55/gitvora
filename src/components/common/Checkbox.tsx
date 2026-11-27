import { useEffect, useRef } from "react";
import clsx from "clsx";

interface CheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  title?: string;
  className?: string;
}

export function Checkbox({ checked, indeterminate, onChange, disabled, label, title, className }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  const box = (
    <input
      ref={ref}
      type="checkbox"
      className="h-[13px] w-[13px] flex-none accent-[var(--c-accent)]"
      checked={checked}
      disabled={disabled}
      title={title}
      aria-label={typeof label === "string" ? label : title}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
    />
  );
  if (!label) return box;
  return (
    <label className={clsx("inline-flex items-center gap-2", disabled && "opacity-60", className)}>
      {box}
      <span>{label}</span>
    </label>
  );
}
