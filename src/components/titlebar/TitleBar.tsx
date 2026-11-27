import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import clsx from "clsx";
import { useApp } from "@/store/app";
import { useRepo } from "@/store/repo";
import { MenuList } from "@/components/common/ContextMenu";
import { buildAppMenu } from "./appMenu";

const win = () => getCurrentWindow();

/** Custom title bar: app icon, application menu, title and window controls. */
export function TitleBar() {
  const native = useApp((s) => s.preferences?.nativeTitleBar ?? false);
  const repoName = useRepo((s) => (s.path ? s.path.split("/").pop() : null));
  const [maximized, setMaximized] = useState(false);
  const [openMenu, setOpenMenu] = useState<number | null>(null);
  const menuRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void win().isMaximized().then(setMaximized);
    void win()
      .onResized(() => {
        void win().isMaximized().then(setMaximized);
      })
      .then((u) => (unlisten = u));
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    document.title = repoName ? `${repoName} — Gitvora` : "Gitvora";
  }, [repoName]);

  // Alt opens the first menu, like native menu bars.
  useEffect(() => {
    let altAlone = false;
    const down = (e: KeyboardEvent) => {
      altAlone = e.key === "Alt" && !e.ctrlKey && !e.shiftKey && !e.metaKey;
      if (e.altKey && e.key !== "Alt") altAlone = false;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Alt" && altAlone) setOpenMenu((m) => (m === null ? 0 : null));
      altAlone = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  useEffect(() => {
    if (openMenu === null) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[role=menu]") && !t.closest("[data-app-menu]")) setOpenMenu(null);
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [openMenu]);

  const menus = buildAppMenu();

  return (
    <div
      className="relative flex h-[30px] flex-none select-none items-center bg-titlebar text-toolbar-fg"
      data-tauri-drag-region={native ? undefined : true}
      onDoubleClick={(e) => {
        if (!native && (e.target as HTMLElement).dataset.tauriDragRegion !== undefined) void win().toggleMaximize();
      }}
    >
      <img src="/gitvora.svg" alt="" className="pointer-events-none mx-2 h-[18px] w-[18px]" draggable={false} />
      <nav className="flex h-full items-center" aria-label="Application menu" data-app-menu>
        {menus.map((m, i) => (
          <button
            key={m.label}
            ref={(el) => {
              menuRefs.current[i] = el;
            }}
            type="button"
            className={clsx(
              "h-full px-2 text-[12px] transition-colors",
              openMenu === i ? "bg-bg text-fg" : "text-toolbar-fg hover:bg-toolbar-hover",
            )}
            onMouseDown={(e) => {
              e.preventDefault();
              setOpenMenu(openMenu === i ? null : i);
            }}
            onMouseEnter={() => openMenu !== null && setOpenMenu(i)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") setOpenMenu((i + 1) % menus.length);
              if (e.key === "ArrowLeft") setOpenMenu((i - 1 + menus.length) % menus.length);
            }}
          >
            {m.label}
          </button>
        ))}
      </nav>
      <div className="pointer-events-none flex-1 truncate text-center text-[12px] text-toolbar-muted" data-tauri-drag-region>
        {native ? "" : repoName ? `${repoName} — Gitvora` : "Gitvora"}
      </div>
      {!native && (
        <div className="flex h-full">
          <WindowButton label="Minimize" onClick={() => void win().minimize()}>
            <Minus size={14} />
          </WindowButton>
          <WindowButton label={maximized ? "Restore" : "Maximize"} onClick={() => void win().toggleMaximize()}>
            {maximized ? <Copy size={12} className="-scale-x-100" /> : <Square size={11} />}
          </WindowButton>
          <WindowButton label="Close" danger onClick={() => void win().close()}>
            <X size={15} />
          </WindowButton>
        </div>
      )}
      {openMenu !== null && menuRefs.current[openMenu] && (
        <MenuList
          key={openMenu}
          items={menus[openMenu].items}
          x={menuRefs.current[openMenu]!.getBoundingClientRect().left}
          y={30}
          onDone={() => setOpenMenu(null)}
        />
      )}
    </div>
  );
}

function WindowButton({ label, onClick, children, danger }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tooltip={label}
      data-tooltip-placement="bottom"
      onClick={onClick}
      className={clsx(
        "flex h-full w-[46px] items-center justify-center text-toolbar-fg transition-colors",
        danger ? "hover:bg-[#e81123] hover:text-white active:bg-[#bf0f1d]" : "hover:bg-toolbar-hover active:bg-white/20",
      )}
    >
      {children}
    </button>
  );
}

/** Invisible edge handles that let the undecorated window be resized. */
export function ResizeHandles() {
  const native = useApp((s) => s.preferences?.nativeTitleBar ?? false);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void win().isMaximized().then(setMaximized);
    void win().onResized(() => void win().isMaximized().then(setMaximized)).then((u) => (unlisten = u));
    return () => unlisten?.();
  }, []);
  if (native || maximized) return null;
  type Dir = "North" | "South" | "East" | "West" | "NorthEast" | "NorthWest" | "SouthEast" | "SouthWest";
  const handle = (dir: Dir, cls: string, cursor: string) => (
    <div
      key={dir}
      className={clsx("fixed z-[300]", cls)}
      style={{ cursor }}
      onMouseDown={(e) => {
        if (e.button === 0) {
          e.preventDefault();
          void win().startResizeDragging(dir);
        }
      }}
    />
  );
  return (
    <>
      {handle("North", "left-2 right-2 top-0 h-[4px]", "ns-resize")}
      {handle("South", "bottom-0 left-2 right-2 h-[4px]", "ns-resize")}
      {handle("West", "bottom-2 left-0 top-2 w-[4px]", "ew-resize")}
      {handle("East", "bottom-2 right-0 top-2 w-[4px]", "ew-resize")}
      {handle("NorthWest", "left-0 top-0 h-2 w-2", "nwse-resize")}
      {handle("NorthEast", "right-0 top-0 h-2 w-2", "nesw-resize")}
      {handle("SouthWest", "bottom-0 left-0 h-2 w-2", "nesw-resize")}
      {handle("SouthEast", "bottom-0 right-0 h-2 w-2", "nwse-resize")}
    </>
  );
}
