// Desktop integration: dialogs, editors, file manager, browser, diagnostics.
import { open } from "@tauri-apps/plugin-dialog";
import { call } from "@/services/ipc";
import type { Diagnostics, EditorInfo, UpdateInfo } from "@/types";

export async function pickFolder(title: string, defaultPath?: string): Promise<string | null> {
  const result = await open({ directory: true, multiple: false, title, defaultPath: defaultPath || undefined });
  return typeof result === "string" ? result : null;
}

export const system = {
  detectEditors: () => call<EditorInfo[]>("detect_editors"),
  openInEditor: (repo: string, file?: string) => call<void>("open_in_editor", { repo, file }),
  openFolder: (path: string) => call<void>("open_folder", { path }),
  openFile: (repo: string, path: string) => call<void>("open_file", { repo, path }),
  revealFile: (repo: string, path: string) => call<void>("reveal_file", { repo, path }),
  openUrl: (url: string) => call<void>("open_external_url", { url }),
  pathExists: (path: string) => call<boolean>("path_exists", { path }),
  defaultCloneDir: () => call<string>("default_clone_dir"),
  diagnostics: () => call<Diagnostics>("diagnostics"),
  readLog: (lines?: number) => call<string>("read_log", { lines }),
  openLogFolder: () => call<void>("open_log_folder"),
  clearCache: () => call<void>("clear_cache"),
  checkForUpdates: () => call<UpdateInfo>("check_for_updates"),
};
