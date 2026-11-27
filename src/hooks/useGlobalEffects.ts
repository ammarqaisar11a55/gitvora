import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useApp, useResolvedTheme } from "@/store/app";
import { useRepo } from "@/store/repo";
import { useUi, toast } from "@/store/ui";
import { runCommand } from "@/store/commands";
import { addRepositoryAtPath } from "@/store/actions";
import { SHORTCUTS, eventToAccelerator, resolveShortcut } from "@/utils/shortcuts";
import { system } from "@/services/filesystem";
import type { ProgressEvent, TrampolinePrompt } from "@/types";

/** Apply the theme and UI scale to the document, following the system when requested. */
export function useThemeEffect() {
  const theme = useResolvedTheme();
  const scale = useApp((s) => s.preferences?.uiScale ?? 1);
  const setSystemDark = useApp((s) => s.setSystemDark);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    document.documentElement.style.setProperty("--ui-scale", String(scale));
  }, [scale]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const onChange = () => setSystemDark(mq.matches);
    mq.addEventListener("change", onChange);
    // The window theme reported by Tauri follows GTK / the desktop portal on Linux.
    const win = getCurrentWindow();
    void win.theme().then((t) => t && setSystemDark(t === "dark"));
    let unlisten: (() => void) | undefined;
    void win.onThemeChanged(({ payload }) => setSystemDark(payload === "dark")).then((u) => (unlisten = u));
    return () => {
      mq.removeEventListener("change", onChange);
      unlisten?.();
    };
  }, [setSystemDark]);
}

/** Global listeners: progress events, focus refresh, shortcuts, drag & drop. */
export function useGlobalEffects() {
  // Progress events from long-running git operations.
  useEffect(() => {
    let un: (() => void) | undefined;
    void listen<ProgressEvent>("git-progress", ({ payload }) => {
      useUi.getState().updateProgress(payload.opId, payload.percent, payload.text);
    }).then((u) => (un = u));
    return () => un?.();
  }, []);

  // Credential prompts relayed by the trampoline (git / ssh asking for input).
  useEffect(() => {
    let un: (() => void) | undefined;
    void listen<TrampolinePrompt>("trampoline-prompt", ({ payload }) => {
      void import("@/components/dialogs/CredentialPromptDialog").then(({ CredentialPromptDialog }) =>
        useUi.getState().openDialog(CredentialPromptDialog, { prompt: payload }),
      );
    }).then((u) => (un = u));
    return () => un?.();
  }, []);

  // Refresh status when the window regains focus (no background polling).
  useEffect(() => {
    let last = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - last < 1500) return;
      last = now;
      const { path, busy } = useRepo.getState();
      if (path && !busy) void useRepo.getState().refreshStatus();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useUi.getState().settingsOpen && useUi.getState().settingsSection === "shortcuts") return;
      const acc = eventToAccelerator(e);
      if (!acc || !acc.includes("+")) return;
      // Let text fields keep their own editing shortcuts.
      const target = e.target as HTMLElement;
      const inText = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
      if (inText && ["Mod+A", "Mod+C", "Mod+V", "Mod+X", "Mod+Z", "Mod+Shift+Z", "Mod+Backspace"].includes(acc)) return;
      if (useUi.getState().dialogs.length > 0 && acc !== "Mod+Enter") return;
      const overrides = useApp.getState().preferences?.shortcuts ?? {};
      const match = SHORTCUTS.find((s) => resolveShortcut(s.id, overrides) === acc);
      if (match) {
        e.preventDefault();
        runCommand(match.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Drag & drop folders onto the window to add them as repositories.
  useEffect(() => {
    let un: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type !== "drop") return;
        for (const p of event.payload.paths) await addRepositoryAtPath(p);
      })
      .then((u) => (un = u));
    return () => un?.();
  }, []);

  // Prevent the webview's default context menu outside text fields.
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("input, textarea, .selectable")) e.preventDefault();
    };
    window.addEventListener("contextmenu", onMenu);
    return () => window.removeEventListener("contextmenu", onMenu);
  }, []);
}

/** Once a day at most, check for a newer release when enabled (non-snap installs). */
export function useUpdateCheck() {
  const ready = useApp((s) => s.ready);
  useEffect(() => {
    if (!ready) return;
    const prefs = useApp.getState().preferences;
    if (!prefs?.checkForUpdates || useApp.getState().inSnap) return;
    if (Date.now() / 1000 - prefs.lastUpdateCheck < 86400) return;
    const t = setTimeout(() => {
      system
        .checkForUpdates()
        .then((u) => {
          if (u.updateAvailable && u.url) {
            toast({
              kind: "info",
              title: `Gitvora ${u.latest} is available`,
              timeout: 15000,
              actions: [{ label: "View release", run: () => void system.openUrl(u.url!) }],
            });
          }
        })
        .catch(() => {});
    }, 10000);
    return () => clearTimeout(t);
  }, [ready]);
}
