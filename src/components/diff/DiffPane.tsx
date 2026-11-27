import { useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Columns2, Rows2, WrapText, Space } from "lucide-react";
import clsx from "clsx";
import type { FileDiff } from "@/types";
import type { AppError } from "@/services/ipc";
import { useApp } from "@/store/app";
import { LoadingPane } from "@/components/common/Spinner";
import { EmptyState } from "@/components/common/EmptyState";
import { DiffViewer, TooLargeDiff, type DiffViewerHandle, type LineSelection } from "./DiffViewer";
import { ImageDiff } from "./ImageDiff";
import { blobImageMime } from "./imageTypes";

export interface ImageSources {
  /** Load the "before" image (or null if none). */
  before: (() => Promise<string | null>) | null;
  after: (() => Promise<string | null>) | null;
}

interface DiffPaneProps {
  path: string;
  diff: FileDiff | null;
  loading: boolean;
  error: AppError | null;
  onForce?: () => void;
  header?: ReactNode;
  images?: ImageSources;
  /** Enables gutter line selection (partial staging). */
  selection?: LineSelection;
  /** Floating actions shown while lines are selected. */
  selectionBar?: ReactNode;
}

export function DiffPane({ path, diff, loading, error, onForce, header, images, selection, selectionBar }: DiffPaneProps) {
  const prefs = useApp((s) => s.preferences);
  const save = useApp((s) => s.savePreferences);
  const viewer = useRef<DiffViewerHandle>(null);
  const [, force] = useState(0);
  const mode = prefs?.diffView ?? "unified";

  let body: ReactNode;
  if (loading && !diff) body = <LoadingPane label="Loading diff…" />;
  else if (error) body = <EmptyState title="Unable to load diff">{error.message}</EmptyState>;
  else if (!diff) body = null;
  else if (diff.binary && blobImageMime(path) && images) body = <ImageDiff key={path} before={images.before} after={images.after} />;
  else if (diff.binary) body = <EmptyState title="Binary file">This binary file has changed. Its contents can't be shown as text.</EmptyState>;
  else if (diff.tooLarge) body = <TooLargeDiff onShow={() => onForce?.()} />;
  else body = <DiffViewer ref={viewer} diff={diff} path={path} mode={mode} wrap={prefs?.diffWrap} tabSize={prefs?.diffTabSize} selection={selection} />;

  const canNavigate = !!diff && !diff.binary && !diff.tooLarge && diff.hunks.length > 1;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex h-[29px] flex-none items-center gap-2 border-b border-line bg-bg-alt px-2">
        <div className="min-w-0 flex-1 truncate">{header}</div>
        {diff && !diff.binary && (diff.additions > 0 || diff.deletions > 0) && (
          <span className="flex-none text-[11px] tabular-nums">
            <span className="text-st-new">+{diff.additions}</span> <span className="text-st-deleted">−{diff.deletions}</span>
          </span>
        )}
        {diff?.similarity != null && diff.status === "renamed" && <span className="flex-none text-[11px] text-fg-muted">{diff.similarity}% similar</span>}
        {diff?.oldMode && diff?.newMode && diff.oldMode !== diff.newMode && (
          <span className="flex-none text-[11px] text-fg-muted">
            mode {diff.oldMode} → {diff.newMode}
          </span>
        )}
        <div className="flex flex-none items-center">
          <IconToggle label="Previous change" disabled={!canNavigate} onClick={() => viewer.current?.prevHunk()}>
            <ChevronUp size={14} />
          </IconToggle>
          <IconToggle label="Next change" disabled={!canNavigate} onClick={() => viewer.current?.nextHunk()}>
            <ChevronDown size={14} />
          </IconToggle>
          <span className="mx-1 h-4 w-px bg-line" />
          <IconToggle label="Unified diff" active={mode === "unified"} onClick={() => void save({ diffView: "unified" })}>
            <Rows2 size={14} />
          </IconToggle>
          <IconToggle label="Split diff" active={mode === "split"} onClick={() => void save({ diffView: "split" })}>
            <Columns2 size={14} />
          </IconToggle>
          <IconToggle label="Wrap long lines" active={!!prefs?.diffWrap} onClick={() => (void save({ diffWrap: !prefs?.diffWrap }), force((n) => n + 1))}>
            <WrapText size={14} />
          </IconToggle>
          <IconToggle
            label="Hide whitespace changes"
            active={!!prefs?.diffIgnoreWhitespace}
            onClick={() => void save({ diffIgnoreWhitespace: !prefs?.diffIgnoreWhitespace })}
          >
            <Space size={14} />
          </IconToggle>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {body}
        {loading && diff && <div className="progress-indeterminate absolute left-0 top-0 h-[2px] w-1/3 bg-accent" />}
        {selectionBar && (
          <div className="pop-in absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-[8px] border border-line bg-bg px-3 py-2" style={{ boxShadow: "0 6px 24px var(--c-shadow)" }}>
            {selectionBar}
          </div>
        )}
      </div>
    </div>
  );
}

function IconToggle({ label, active, onClick, disabled, children }: { label: string; active?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className={clsx("flex h-[22px] w-[24px] items-center justify-center rounded text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-40", active && "!bg-selected !text-fg")}
      aria-label={label}
      aria-pressed={active}
      data-tooltip={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
