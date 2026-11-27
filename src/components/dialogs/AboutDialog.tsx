import { useApp } from "@/store/app";
import { Dialog } from "@/components/common/Dialog";
import * as actions from "@/store/actions";

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const version = useApp((s) => s.appVersion);
  const gitInfo = useApp((s) => s.gitInfo);
  const inSnap = useApp((s) => s.inSnap);
  return (
    <Dialog title="About Gitvora" onClose={onClose} width={400} footer={<button type="button" className="btn btn-primary" onClick={onClose}>Close</button>}>
      <div className="flex flex-col items-center gap-2 py-2 text-center">
        <img src="/gitvora.svg" alt="" className="h-16 w-16" />
        <div className="text-[18px] font-semibold">Gitvora</div>
        <div className="selectable text-fg-muted">
          Version {version}
          {inSnap ? " (snap)" : ""}
        </div>
        {gitInfo && <div className="selectable text-fg-muted">Git {gitInfo.version}</div>}
        <p className="mt-2 text-fg-muted">A fast, friendly Git client for Linux. Free and open source under the MIT license.</p>
        <p className="text-[11px] text-fg-muted">
          Gitvora is an independent project and is not affiliated with or endorsed by GitHub, Inc. GitHub is a trademark of GitHub, Inc.
        </p>
        <div className="mt-2 flex gap-3">
          <button type="button" className="btn-link" onClick={() => void actions.openUrl("https://github.com/ammarqaisar11a55/gitvora")}>
            Source code
          </button>
          <button type="button" className="btn-link" onClick={() => void actions.openUrl("https://github.com/ammarqaisar11a55/gitvora/blob/main/LICENSE")}>
            License
          </button>
          <button type="button" className="btn-link" onClick={() => void actions.openUrl("https://github.com/ammarqaisar11a55/gitvora/blob/main/THIRD_PARTY_NOTICES.md")}>
            Third-party notices
          </button>
        </div>
      </div>
    </Dialog>
  );
}
