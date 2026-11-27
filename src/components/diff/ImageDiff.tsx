import { useEffect, useState } from "react";
import { Spinner } from "@/components/common/Spinner";

function useImage(loader: (() => Promise<string | null>) | null) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setSrc(undefined);
    if (!loader) {
      setSrc(null);
      return;
    }
    loader()
      .then((s) => alive && setSrc(s))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [loader]);
  return src;
}

function Panel({ label, src, tone }: { label: string; src: string | null | undefined; tone: "del" | "add" }) {
  const [dims, setDims] = useState<string>("");
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
      <div className={tone === "del" ? "font-semibold text-st-deleted" : "font-semibold text-st-new"}>{label}</div>
      <div
        className="flex min-h-[120px] w-full flex-1 items-center justify-center rounded border p-2"
        style={{
          borderColor: tone === "del" ? "var(--c-danger-border)" : "var(--c-success-border)",
          backgroundImage: "repeating-conic-gradient(var(--c-bg-alt) 0% 25%, var(--c-bg) 0% 50%)",
          backgroundSize: "16px 16px",
        }}
      >
        {src === undefined ? (
          <Spinner />
        ) : src === null ? (
          <span className="text-fg-muted">No image</span>
        ) : (
          <img src={src} alt={label} className="max-h-[60vh] max-w-full object-contain" onLoad={(e) => setDims(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />
        )}
      </div>
      <div className="text-[11px] text-fg-muted">{dims}</div>
    </div>
  );
}

export function ImageDiff({ before, after }: { before: (() => Promise<string | null>) | null; after: (() => Promise<string | null>) | null }) {
  const a = useImage(before);
  const b = useImage(after);
  return (
    <div className="flex h-full gap-4 overflow-auto p-4">
      {before && <Panel label="Before" src={a} tone="del" />}
      {after && <Panel label="After" src={b} tone="add" />}
    </div>
  );
}
