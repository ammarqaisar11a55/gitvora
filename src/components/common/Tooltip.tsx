import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Global tooltip: any element with `data-tooltip="…"` shows a styled tooltip
 * after a short hover delay. Mounted once at the root.
 */
export function TooltipHost() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let current: HTMLElement | null = null;
    const clear = () => {
      window.clearTimeout(timer);
      current = null;
      setTip(null);
    };
    const onOver = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tooltip]");
      if (el === current) return;
      clear();
      if (!el) return;
      current = el;
      timer = window.setTimeout(() => {
        const text = el.dataset.tooltip;
        if (!text || !document.contains(el)) return;
        const r = el.getBoundingClientRect();
        const below = r.top < 60 || el.dataset.tooltipPlacement === "bottom";
        setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + 6 : r.top - 6, below });
      }, 450);
    };
    window.addEventListener("mouseover", onOver);
    window.addEventListener("mousedown", clear, true);
    window.addEventListener("keydown", clear, true);
    window.addEventListener("scroll", clear, true);
    return () => {
      window.removeEventListener("mouseover", onOver);
      window.removeEventListener("mousedown", clear, true);
      window.removeEventListener("keydown", clear, true);
      window.removeEventListener("scroll", clear, true);
      window.clearTimeout(timer);
    };
  }, []);

  if (!tip) return null;
  return createPortal(
    <div
      role="tooltip"
      className="pointer-events-none fixed z-[200] max-w-[320px] rounded-[4px] px-2 py-1 text-[11px] leading-snug shadow-lg"
      style={{
        left: Math.min(Math.max(tip.x, 80), window.innerWidth - 80),
        top: tip.y,
        transform: `translate(-50%, ${tip.below ? "0" : "-100%"})`,
        background: "var(--c-tooltip)",
        color: "var(--c-tooltip-fg)",
        whiteSpace: "pre-line",
      }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
