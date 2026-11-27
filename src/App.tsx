import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TriangleAlert } from "lucide-react";
import { useApp } from "@/store/app";
import { useRepo } from "@/store/repo";
import { useUi } from "@/store/ui";
import { TitleBar, ResizeHandles } from "@/components/titlebar/TitleBar";
import { Toolbar } from "@/components/navigation/Toolbar";
import { RepositoryPage } from "@/pages/Repository/RepositoryPage";
import { GetStarted, Onboarding } from "@/pages/Welcome/WelcomePage";
import { SettingsPage } from "@/pages/Settings/SettingsPage";
import { DialogHost } from "@/components/common/DialogHost";
import { Toasts } from "@/components/common/Toasts";
import { ContextMenuHost } from "@/components/common/ContextMenu";
import { TooltipHost } from "@/components/common/Tooltip";
import { ProgressPanel } from "@/components/common/ProgressPanel";
import { EmptyState } from "@/components/common/EmptyState";
import { useGlobalEffects, useThemeEffect, useUpdateCheck } from "@/hooks/useGlobalEffects";

export default function App() {
  const ready = useApp((s) => s.ready);
  const bootError = useApp((s) => s.bootError);
  const gitError = useApp((s) => s.gitError);
  const selected = useApp((s) => s.selectedRepository);
  const onboarded = useApp((s) => s.onboardingComplete);
  const lastTab = useApp((s) => s.lastTab);
  const repoPath = useRepo((s) => s.path);
  const settingsOpen = useUi((s) => s.settingsOpen);

  useThemeEffect();
  useGlobalEffects();
  useUpdateCheck();

  useEffect(() => {
    void useApp.getState().init();
  }, []);

  // Show the window once the first frame with the right theme is ready (avoids a white flash).
  useEffect(() => {
    if (!ready) return;
    requestAnimationFrame(() => {
      const w = getCurrentWindow();
      void w.show().then(() => w.setFocus());
    });
  }, [ready]);

  // Open the selected repository.
  useEffect(() => {
    if (!ready) return;
    if (selected && selected !== repoPath) {
      void useRepo.getState().open(selected, lastTab[selected] === "history" ? "history" : "changes");
    } else if (!selected && repoPath) {
      useRepo.getState().close();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, selected]);

  if (!ready) return null;

  let content;
  if (bootError) {
    content = <EmptyState icon={<TriangleAlert size={40} />} title="Gitvora failed to start">{bootError}</EmptyState>;
  } else if (gitError) {
    content = <GitMissing />;
  } else if (!onboarded && !selected) {
    content = <Onboarding />;
  } else if (!selected) {
    content = <GetStarted />;
  } else {
    content = <RepositoryPage />;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <TitleBar />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {!gitError && (onboarded || selected) && <Toolbar />}
        <div className="flex min-h-0 flex-1">{content}</div>
        {settingsOpen && <SettingsPage />}
      </div>
      <DialogHost />
      <ContextMenuHost />
      <TooltipHost />
      <Toasts />
      <ProgressPanel />
      <ResizeHandles />
    </div>
  );
}

function GitMissing() {
  const gitError = useApp((s) => s.gitError);
  return (
    <EmptyState icon={<TriangleAlert size={44} />} title="Git is required">
      <p>Gitvora uses the Git command-line tool, which could not be found on this system.</p>
      <p className="mt-2 text-fg-muted">{gitError?.message}</p>
      <pre className="selectable mt-3 rounded bg-bg-alt p-3 text-left font-mono text-[12px]">
        {"# Ubuntu / Debian / Mint / Pop!_OS\nsudo apt install git\n\n# Fedora\nsudo dnf install git\n\n# Arch\nsudo pacman -S git"}
      </pre>
      <button type="button" className="btn btn-primary mt-4" onClick={() => void useApp.getState().reload()}>
        Try again
      </button>
    </EmptyState>
  );
}
