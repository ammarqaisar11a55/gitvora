import { create } from "zustand";
import { call } from "@/services/ipc";
import { repositories as repoApi } from "@/services/git";
import type { Account, AppErrorPayload, Bootstrap, Preferences, RepositoryEntry } from "@/types";

interface AppState {
  ready: boolean;
  bootError: string | null;
  appVersion: string;
  inSnap: boolean;
  deviceFlowAvailable: boolean;
  gitInfo: { path: string; version: string } | null;
  gitError: AppErrorPayload | null;
  preferences: Preferences | null;
  repositories: RepositoryEntry[];
  selectedRepository: string | null;
  lastTab: Record<string, string>;
  accounts: Account[];
  onboardingComplete: boolean;
  systemDark: boolean;

  init: () => Promise<void>;
  reload: () => Promise<void>;
  savePreferences: (patch: Partial<Preferences>) => Promise<void>;
  addRepository: (entry: RepositoryEntry) => void;
  removeRepository: (path: string) => Promise<void>;
  selectRepository: (path: string | null) => Promise<void>;
  setLastTab: (repo: string, tab: string) => void;
  setAccounts: (accounts: Account[]) => void;
  setSystemDark: (dark: boolean) => void;
  completeOnboarding: () => Promise<void>;
}

function apply(set: (s: Partial<AppState>) => void, b: Bootstrap) {
  set({
    appVersion: b.appVersion,
    inSnap: b.inSnap,
    deviceFlowAvailable: b.deviceFlowAvailable,
    gitInfo: b.git,
    gitError: b.gitError,
    preferences: b.state.preferences,
    repositories: b.state.repositories,
    selectedRepository: b.state.selectedRepository,
    lastTab: b.state.lastTab ?? {},
    accounts: b.state.accounts,
    onboardingComplete: b.state.onboardingComplete,
  });
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  bootError: null,
  appVersion: "",
  inSnap: false,
  deviceFlowAvailable: false,
  gitInfo: null,
  gitError: null,
  preferences: null,
  repositories: [],
  selectedRepository: null,
  lastTab: {},
  accounts: [],
  onboardingComplete: false,
  systemDark: false,

  init: async () => {
    try {
      const b = await call<Bootstrap>("app_bootstrap");
      apply(set, b);
      set({ ready: true });
    } catch (e) {
      set({ bootError: e instanceof Error ? e.message : String(e), ready: true });
    }
  },

  reload: async () => {
    const b = await call<Bootstrap>("app_bootstrap");
    apply(set, b);
  },

  savePreferences: async (patch) => {
    const current = get().preferences;
    if (!current) return;
    const next = { ...current, ...patch };
    set({ preferences: next });
    const saved = await call<Preferences>("save_preferences", { preferences: next });
    set({ preferences: saved });
  },

  addRepository: (entry) =>
    set((s) => ({
      repositories: [...s.repositories.filter((r) => r.path !== entry.path), entry],
      selectedRepository: entry.path,
      onboardingComplete: true,
    })),

  removeRepository: async (path) => {
    await repoApi.remove(path);
    set((s) => {
      const remaining = s.repositories.filter((r) => r.path !== path);
      const selected =
        s.selectedRepository === path
          ? ([...remaining].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0]?.path ?? null)
          : s.selectedRepository;
      return { repositories: remaining, selectedRepository: selected };
    });
  },

  selectRepository: async (path) => {
    set((s) => ({
      selectedRepository: path,
      repositories: s.repositories.map((r) => (r.path === path ? { ...r, lastOpenedAt: Date.now() / 1000 } : r)),
    }));
    await repoApi.select(path);
  },

  setLastTab: (repo, tab) => {
    set((s) => ({ lastTab: { ...s.lastTab, [repo]: tab } }));
    void call("set_last_tab", { repo, tab }).catch(() => {});
  },

  setAccounts: (accounts) => set({ accounts }),
  setSystemDark: (systemDark) => set({ systemDark }),
  completeOnboarding: async () => {
    set({ onboardingComplete: true });
    await call("complete_onboarding");
  },
}));

export function useResolvedTheme(): "light" | "dark" {
  const pref = useApp((s) => s.preferences?.theme ?? "system");
  const systemDark = useApp((s) => s.systemDark);
  return pref === "system" ? (systemDark ? "dark" : "light") : pref;
}
