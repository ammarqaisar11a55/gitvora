import { useEffect, useState } from "react";
import { FolderSearch, TriangleAlert } from "lucide-react";
import { useRepo } from "@/store/repo";
import { useApp } from "@/store/app";
import { useResizable } from "@/hooks/useResizable";
import { switchTab } from "@/store/commands";
import * as actions from "@/store/actions";
import { pickFolder } from "@/services/filesystem";
import { ChangesList } from "@/components/changes/ChangesList";
import { CommitMessage } from "@/components/changes/CommitMessage";
import { OperationBanner } from "@/components/changes/OperationBanner";
import { ChangesMain } from "@/components/changes/ChangesMain";
import { HistoryList } from "@/components/history/HistoryList";
import { CommitDetails } from "@/components/history/CommitDetails";
import { RepositoryNotices } from "@/components/repository/RepositoryNotices";
import { LoadingPane } from "@/components/common/Spinner";
import { EmptyState } from "@/components/common/EmptyState";

export function RepositoryPage() {
  const path = useRepo((s) => s.path);
  const loading = useRepo((s) => s.loading);
  const loadError = useRepo((s) => s.loadError);
  const status = useRepo((s) => s.status);
  const tab = useRepo((s) => s.tab);
  const prefWidth = useApp((s) => s.preferences?.sidebarWidth ?? 260);
  const savePrefs = useApp((s) => s.savePreferences);
  const [width, setWidth] = useState(prefWidth);
  useEffect(() => setWidth(prefWidth), [prefWidth]);
  const startResize = useResizable(width, setWidth, (w) => void savePrefs({ sidebarWidth: w }), 220, 520);

  if (!path) return null;
  if (loadError && !status) return <RepositoryError />;
  if (loading && !status) return <LoadingPane label="Opening repository…" />;
  if (!status) return null;

  const changeCount = status.files.length;
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex min-h-0 flex-none flex-col border-r border-line bg-bg" style={{ width }}>
        <div className="tab-bar flex-none" role="tablist" aria-label="Repository view">
          <button type="button" role="tab" className="tab" aria-selected={tab === "changes"} onClick={() => switchTab("changes")}>
            Changes {changeCount > 0 && <span className="count-badge">{changeCount}</span>}
          </button>
          <button type="button" role="tab" className="tab" aria-selected={tab === "history"} onClick={() => switchTab("history")}>
            History
          </button>
        </div>
        {tab === "changes" ? (
          <>
            <OperationBanner />
            <ChangesList />
            <CommitMessage />
          </>
        ) : (
          <HistoryList />
        )}
      </aside>
      <div
        className="w-[5px] flex-none -translate-x-[3px] cursor-col-resize hover:bg-accent/30"
        style={{ marginRight: -5 }}
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
      />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <RepositoryNotices />
        <div className="min-h-0 flex-1">{tab === "changes" ? <ChangesMain /> : <CommitDetails />}</div>
      </main>
    </div>
  );
}

function RepositoryError() {
  const path = useRepo((s) => s.path)!;
  const loadError = useRepo((s) => s.loadError)!;
  const name = path.split("/").pop() ?? path;
  const missing = loadError.kind === "notFound";
  return (
    <EmptyState icon={missing ? <FolderSearch size={44} /> : <TriangleAlert size={44} />} title={missing ? `Can't find “${name}”` : `Unable to open “${name}”`}>
      <p className="selectable">{missing ? `It was last seen at ${path}. It may have been moved, renamed or deleted.` : loadError.message}</p>
      {loadError.detail && <pre className="selectable mt-2 max-h-32 overflow-auto rounded bg-bg-alt p-2 text-left font-mono text-[11px]">{loadError.detail}</pre>}
      <div className="mt-4 flex justify-center gap-2">
        {missing && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              const p = await pickFolder(`Locate ${name}`);
              if (p && (await actions.addRepositoryAtPath(p))) await useApp.getState().removeRepository(path);
            }}
          >
            Locate…
          </button>
        )}
        {!missing && (
          <button type="button" className="btn btn-primary" onClick={() => void useRepo.getState().open(path)}>
            Try again
          </button>
        )}
        <button type="button" className="btn" onClick={() => void actions.removeRepository(path, name)}>
          Remove from Gitvora
        </button>
      </div>
    </EmptyState>
  );
}
