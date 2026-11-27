import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { FilterInput } from "./FilterInput";

export interface FilterGroup<T> {
  id: string;
  label: string;
  items: T[];
}

interface FilterListProps<T> {
  groups: FilterGroup<T>[];
  getKey: (item: T) => string;
  getText: (item: T) => string;
  renderItem: (item: T, matches: boolean) => ReactNode;
  onSelect: (item: T) => void;
  onContextMenu?: (e: React.MouseEvent, item: T) => void;
  selectedKey?: string | null;
  placeholder?: string;
  filterExtra?: ReactNode;
  emptyText?: ReactNode;
  rowHeight?: number;
  filter?: string;
  onFilterChange?: (v: string) => void;
  footer?: ReactNode;
}

/** Filterable, keyboard-navigable grouped list (repository / branch pickers). */
export function FilterList<T>({
  groups,
  getKey,
  getText,
  renderItem,
  onSelect,
  onContextMenu,
  selectedKey,
  placeholder,
  filterExtra,
  emptyText = "No results",
  rowHeight = 30,
  filter: controlledFilter,
  onFilterChange,
  footer,
}: FilterListProps<T>) {
  const [localFilter, setLocalFilter] = useState("");
  const filter = controlledFilter ?? localFilter;
  const setFilter = onFilterChange ?? setLocalFilter;
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return groups.filter((g) => g.items.length > 0);
    const terms = q.split(/\s+/);
    return groups
      .map((g) => ({ ...g, items: g.items.filter((i) => terms.every((t) => getText(i).toLowerCase().includes(t))) }))
      .filter((g) => g.items.length > 0);
  }, [groups, filter, getText]);

  const flat = useMemo(() => filtered.flatMap((g) => g.items), [filtered]);

  useEffect(() => {
    setActive(0);
  }, [filter]);

  useEffect(() => {
    if (selectedKey && !filter) {
      const idx = flat.findIndex((i) => getKey(i) === selectedKey);
      if (idx >= 0) setActive(idx);
    }
    // only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(flat.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && flat[active]) {
      e.preventDefault();
      onSelect(flat[active]);
    }
  };

  let index = -1;
  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="flex flex-none items-center gap-2 border-b border-line p-2">
        <FilterInput ref={inputRef} value={filter} onChange={setFilter} placeholder={placeholder} autoFocus className="flex-1" />
        {filterExtra}
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto list-focused" role="listbox">
        {flat.length === 0 && <div className="p-6 text-center text-fg-muted">{emptyText}</div>}
        {filtered.map((g) => (
          <div key={g.id} role="group" aria-label={g.label}>
            {g.label && (
              <div className="sticky top-0 z-10 border-b border-line bg-bg-alt px-3 py-1 text-[11px] font-semibold text-fg-muted">{g.label}</div>
            )}
            {g.items.map((item) => {
              index++;
              const i = index;
              const key = getKey(item);
              return (
                <div
                  key={`${g.id}:${key}`}
                  data-index={i}
                  role="option"
                  aria-selected={i === active}
                  data-selected={i === active}
                  className={clsx("list-row px-3", i === active && "!bg-active !text-active-fg")}
                  style={{ minHeight: rowHeight }}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => onSelect(item)}
                  onContextMenu={onContextMenu ? (e) => onContextMenu(e, item) : undefined}
                >
                  {renderItem(item, key === selectedKey)}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {footer}
    </div>
  );
}
