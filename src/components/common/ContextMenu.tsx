import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { ChevronRight } from "lucide-react";
import { displayAccelerator } from "@/utils/shortcuts";

export interface MenuItem {
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  shortcut?: string;
  separator?: boolean;
  submenu?: MenuItem[];
  hidden?: boolean;
}

interface MenuState {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  show: (x: number, y: number, items: MenuItem[]) => void;
  hide: () => void;
}

const useMenu = create<MenuState>((set) => ({
  menu: null,
  show: (x, y, items) => set({ menu: { x, y, items } }),
  hide: () => set({ menu: null }),
}));

/** Open a context menu at the mouse position. */
export function showContextMenu(e: React.MouseEvent | MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  useMenu.getState().show(e.clientX, e.clientY, items.filter((i) => !i.hidden));
}

export function showMenuAt(x: number, y: number, items: MenuItem[]) {
  useMenu.getState().show(x, y, items.filter((i) => !i.hidden));
}

export function MenuList({ items, onDone, x, y }: { items: MenuItem[]; onDone: () => void; x: number; y: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [active, setActive] = useState(-1);
  const [openSub, setOpenSub] = useState<number | null>(null);
  const visible = items.filter((i) => !i.hidden);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
  }, [x, y]);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  const actionable = visible.map((i, idx) => (!i.separator && !i.disabled ? idx : -1)).filter((i) => i >= 0);

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="menu"
      className="menu pop-in fixed z-[100]"
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const cur = actionable.indexOf(active);
          const next = e.key === "ArrowDown" ? actionable[(cur + 1) % actionable.length] : actionable[(cur - 1 + actionable.length) % actionable.length];
          setActive(next ?? -1);
        } else if (e.key === "Enter" && active >= 0) {
          e.preventDefault();
          const item = visible[active];
          if (item.submenu) setOpenSub(active);
          else {
            onDone();
            item.onClick?.();
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onDone();
        }
      }}
    >
      {visible.map((item, idx) =>
        item.separator ? (
          <div key={idx} className="menu-separator" />
        ) : (
          <div key={idx} className="relative" onMouseEnter={() => { setActive(idx); setOpenSub(item.submenu ? idx : null); }}>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              data-active={active === idx}
              disabled={item.disabled}
              style={item.danger && active !== idx ? { color: "var(--c-danger)" } : undefined}
              onClick={() => {
                if (item.submenu) return setOpenSub(idx);
                onDone();
                item.onClick?.();
              }}
            >
              <span className="truncate">{item.label}</span>
              {item.shortcut && <span className="menu-shortcut">{displayAccelerator(item.shortcut)}</span>}
              {item.submenu && <ChevronRight size={12} className="ml-auto" />}
            </button>
            {item.submenu && openSub === idx && ref.current && (
              <MenuList
                items={item.submenu}
                onDone={onDone}
                x={ref.current.getBoundingClientRect().right - 2}
                y={(ref.current.children[idx] as HTMLElement).getBoundingClientRect().top - 4}
              />
            )}
          </div>
        ),
      )}
    </div>
  );
}

/** Root renderer; mount once. */
export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);
  const hide = useMenu((s) => s.hide);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("[role=menu]")) hide();
    };
    const onBlur = () => hide();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", onBlur);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", onBlur);
    };
  }, [menu, hide]);
  if (!menu) return null;
  return <MenuList items={menu.items} x={menu.x} y={menu.y} onDone={hide} />;
}
