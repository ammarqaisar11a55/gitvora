import { useState } from "react";
import { HardDriveDownload, Layers, X } from "lucide-react";
import { useRepo } from "@/store/repo";
import * as actions from "@/store/actions";
import { git } from "@/services/git";

/** Contextual banners: missing Git LFS, uninitialised submodules, shallow clones. */
export function RepositoryNotices() {
  const info = useRepo((s) => s.info);
  const path = useRepo((s) => s.path);
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  if (!info || !path) return null;
  const notices: { id: string; icon: React.ReactNode; text: string; action?: { label: string; run: () => void } }[] = [];
  if (info.lfs.used && !info.lfs.installed) {
    notices.push({
      id: `lfs:${path}`,
      icon: <HardDriveDownload size={14} />,
      text: "This repository uses Git LFS, but git-lfs is not installed. Large files will appear as pointer files.",
    });
  }
  const uninit = info.submodules.filter((s) => s.state === "notInitialized").length;
  if (uninit > 0) {
    notices.push({
      id: `sub:${path}`,
      icon: <Layers size={14} />,
      text: `${uninit} submodule${uninit === 1 ? " is" : "s are"} not initialized.`,
      action: {
        label: "Initialize submodules",
        run: () =>
          void actions.run("Update submodules", (r) => actions.withProgress("Updating submodules", (opId) => git.updateSubmodules(r, opId)), {
            success: "Submodules updated",
          }),
      },
    });
  }
  const visible = notices.filter((n) => !dismissed[n.id]);
  if (visible.length === 0) return null;
  return (
    <div className="flex-none">
      {visible.map((n) => (
        <div key={n.id} className="flex items-center gap-2 border-b border-warning-line bg-warning-subtle px-3 py-1.5 text-[12px]">
          <span className="text-warning">{n.icon}</span>
          <span className="flex-1">{n.text}</span>
          {n.action && (
            <button type="button" className="btn h-[22px]" onClick={n.action.run}>
              {n.action.label}
            </button>
          )}
          <button type="button" className="rounded p-0.5 hover:bg-hover" aria-label="Dismiss" onClick={() => setDismissed((d) => ({ ...d, [n.id]: true }))}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
