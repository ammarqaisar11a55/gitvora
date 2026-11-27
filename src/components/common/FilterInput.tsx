import { forwardRef } from "react";
import { Search, X } from "lucide-react";
import clsx from "clsx";

interface FilterInputProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

export const FilterInput = forwardRef<HTMLInputElement, FilterInputProps>(function FilterInput(
  { value, onChange, placeholder = "Filter", className, autoFocus, onKeyDown },
  ref,
) {
  return (
    <div className={clsx("relative flex items-center", className)}>
      <Search size={13} className="pointer-events-none absolute left-2 text-fg-muted" />
      <input
        ref={ref}
        className="input pl-7 pr-7"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
          onKeyDown?.(e);
        }}
      />
      {value && (
        <button type="button" className="absolute right-1 rounded p-1 text-fg-muted hover:bg-hover" onClick={() => onChange("")} aria-label="Clear filter">
          <X size={12} />
        </button>
      )}
    </div>
  );
});
