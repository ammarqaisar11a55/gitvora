import { useCallback, useRef } from "react";

/** Pointer-drag helper for resizable panes. Calls `onResize` with the new width. */
export function useResizable(width: number, onResize: (w: number) => void, onCommit?: (w: number) => void, min = 200, max = 600) {
  const start = useRef<{ x: number; w: number } | null>(null);
  return useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      start.current = { x: e.clientX, w: width };
      let last = width;
      const move = (ev: PointerEvent) => {
        if (!start.current) return;
        last = Math.round(Math.min(max, Math.max(min, start.current.w + ev.clientX - start.current.x)));
        onResize(last);
      };
      const up = () => {
        start.current = null;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        document.body.style.cursor = "";
        onCommit?.(last);
      };
      document.body.style.cursor = "col-resize";
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [width, onResize, onCommit, min, max],
  );
}
