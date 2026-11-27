import { create } from "zustand";
import { git, repositories } from "@/services/git";
import { github } from "@/services/github";
import { AppError, toAppError } from "@/services/ipc";
import type {
  Branch,
  Commit,
  PullRequest,
  RepositoryInfo,
  RepositoryStatus,
  StashEntry,
  Tag,
} from "@/types";

export type RepoTab = "changes" | "history";

export interface CommitDraft {
  summary: string;
  description: string;
  amend: boolean;
}

export interface CompareState {
  branch: string;
  direction: "behind" | "ahead";
}

const HISTORY_PAGE = 100;

interface RepoState {
  path: string | null;
  loading: boolean;
  loadError: AppError | null;
  info: RepositoryInfo | null;
  status: RepositoryStatus | null;
  branches: Branch[];
  stashes: StashEntry[];
  tags: Tag[];
  identity: { name: string | null; email: string | null } | null;
  tab: RepoTab;

  // Changes view
  selectedPaths: string[];
  anchorPath: string | null;
  changesSide: "unstaged" | "staged";
  selectedStash: number | null;

  // History view
  commits: Commit[];
  historyLoading: boolean;
  historyDone: boolean;
  historySearch: string;
  selectedCommit: string | null;
  selectedCommitFile: string | null;
  unpushed: Set<string>;
  compare: CompareState | null;
  compareCounts: Record<string, [number, number]>;

  drafts: Record<string, CommitDraft>;
  busy: string | null;
  lastFetched: Record<string, number>;
  pullRequests: PullRequest[];
  pullRequestsError: string | null;

  open: (path: string, tab?: RepoTab) => Promise<void>;
  close: () => void;
  refreshStatus: () => Promise<void>;
  refreshBranches: () => Promise<void>;
  refreshInfo: () => Promise<void>;
  refreshStashes: () => Promise<void>;
  refreshTags: () => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshPullRequests: () => Promise<void>;
  loadHistory: (reset?: boolean) => Promise<void>;
  setTab: (tab: RepoTab) => void;
  selectPaths: (paths: string[], anchor?: string | null) => void;
  setChangesSide: (side: "unstaged" | "staged") => void;
  selectStash: (index: number | null) => void;
  selectCommit: (sha: string | null) => void;
  selectCommitFile: (path: string | null) => void;
  setHistorySearch: (q: string) => void;
  setCompare: (c: CompareState | null) => void;
  setDraft: (patch: Partial<CommitDraft>) => void;
  clearDraft: () => void;
  setBusy: (op: string | null) => void;
  markFetched: () => void;
}

const emptyDraft: CommitDraft = { summary: "", description: "", amend: false };

export const useRepo = create<RepoState>((set, get) => {
  /** Run `fn` and only apply the result if the repository is still the same. */
  const guarded = async <T>(fn: (path: string) => Promise<T>, apply: (v: T) => void) => {
    const path = get().path;
    if (!path) return;
    const v = await fn(path);
    if (get().path === path) apply(v);
  };

  return {
    path: null,
    loading: false,
    loadError: null,
    info: null,
    status: null,
    branches: [],
    stashes: [],
    tags: [],
    identity: null,
    tab: "changes",
    selectedPaths: [],
    anchorPath: null,
    changesSide: "unstaged",
    selectedStash: null,
    commits: [],
    historyLoading: false,
    historyDone: false,
    historySearch: "",
    selectedCommit: null,
    selectedCommitFile: null,
    unpushed: new Set(),
    compare: null,
    compareCounts: {},
    drafts: {},
    busy: null,
    lastFetched: {},
    pullRequests: [],
    pullRequestsError: null,

    open: async (path, tab) => {
      set({
        path,
        loading: true,
        loadError: null,
        info: null,
        status: null,
        branches: [],
        stashes: [],
        tags: [],
        identity: null,
        tab: tab ?? "changes",
        selectedPaths: [],
        anchorPath: null,
        selectedStash: null,
        commits: [],
        historyDone: false,
        historySearch: "",
        selectedCommit: null,
        selectedCommitFile: null,
        unpushed: new Set(),
        compare: null,
        compareCounts: {},
        busy: null,
        pullRequests: [],
        pullRequestsError: null,
      });
      try {
        const status = await git.status(path);
        if (get().path !== path) return;
        set({ status, loading: false });
        await Promise.all([get().refreshBranches(), get().refreshInfo(), get().refreshStashes(), get().loadHistory(true)]);
        void get().refreshTags();
        void git
          .identity(path)
          .then((identity) => get().path === path && set({ identity }))
          .catch(() => {});
        void get().refreshPullRequests();
      } catch (e) {
        if (get().path === path) set({ loading: false, loadError: toAppError(e) });
      }
    },

    close: () => set({ path: null, status: null, info: null, branches: [], commits: [], loadError: null }),

    refreshStatus: async () => {
      const before = get().status?.headOid;
      try {
        await guarded(git.status, (status) => {
          const paths = new Set(status.files.map((f) => f.path));
          set((s) => ({ status, loadError: null, selectedPaths: s.selectedPaths.filter((p) => paths.has(p)) }));
        });
      } catch (e) {
        set({ loadError: toAppError(e) });
        return;
      }
      if (get().status?.headOid !== before) {
        await Promise.all([get().loadHistory(true), get().refreshBranches()]);
      }
    },

    refreshBranches: async () => {
      await guarded(git.branches, (branches) => set({ branches })).catch(() => {});
      // Track which commits are unpushed so history can mark them.
      const st = get().status;
      if (st?.upstream && st.ahead > 0) {
        await guarded(
          (p) => git.revList(p, "HEAD", st.upstream!, 500),
          (shas) => set({ unpushed: new Set(shas) }),
        ).catch(() => {});
      } else {
        set({ unpushed: new Set() });
      }
    },

    refreshInfo: async () => {
      await guarded(repositories.info, (info) => set({ info })).catch(() => {});
    },

    refreshStashes: async () => {
      await guarded(git.stashList, (stashes) =>
        set((s) => ({ stashes, selectedStash: s.selectedStash !== null && s.selectedStash < stashes.length ? s.selectedStash : null })),
      ).catch(() => {});
    },

    refreshTags: async () => {
      await guarded(git.tags, (tags) => set({ tags })).catch(() => {});
    },

    refreshAll: async () => {
      await get().refreshStatus();
      await Promise.all([get().refreshBranches(), get().refreshInfo(), get().refreshStashes(), get().refreshTags()]);
    },

    refreshPullRequests: async () => {
      const info = get().info;
      const origin = info?.remotes.find((r) => r.name === "origin") ?? info?.remotes[0];
      const isGitHub = origin?.hosted && (origin.hosted.kind === "gitHub" || origin.hosted.kind === "gitHubEnterprise");
      if (!isGitHub || !origin?.accountId) {
        set({ pullRequests: [], pullRequestsError: null });
        return;
      }
      try {
        await guarded((p) => github.pullRequests(p, "open", true), (pullRequests) => set({ pullRequests, pullRequestsError: null }));
      } catch (e) {
        set({ pullRequestsError: toAppError(e).message });
      }
    },

    loadHistory: async (reset = false) => {
      const { path, historyLoading, historyDone, commits, historySearch, compare } = get();
      if (!path || (historyLoading && !reset) || (historyDone && !reset)) return;
      set({ historyLoading: true });
      const skip = reset ? 0 : commits.length;
      let rev: string | undefined;
      if (compare) {
        rev = compare.direction === "behind" ? `HEAD..${compare.branch}` : `${compare.branch}..HEAD`;
      }
      try {
        const page = await git.log(path, { skip, limit: HISTORY_PAGE, search: historySearch || undefined, rev });
        if (get().path !== path) return;
        set((s) => {
          const next = reset ? page : [...s.commits, ...page];
          const selected = s.selectedCommit && next.some((c) => c.sha === s.selectedCommit) ? s.selectedCommit : (next[0]?.sha ?? null);
          return {
            commits: next,
            historyDone: page.length < HISTORY_PAGE,
            historyLoading: false,
            selectedCommit: selected,
            selectedCommitFile: selected === s.selectedCommit ? s.selectedCommitFile : null,
          };
        });
      } catch (e) {
        set({ historyLoading: false, historyDone: true });
        throw e;
      }
    },

    setTab: (tab) => set({ tab }),
    selectPaths: (paths, anchor) => set((s) => ({ selectedPaths: paths, anchorPath: anchor === undefined ? s.anchorPath : anchor, selectedStash: null })),
    setChangesSide: (changesSide) => set({ changesSide }),
    selectStash: (selectedStash) => set({ selectedStash, selectedPaths: selectedStash === null ? get().selectedPaths : [] }),
    selectCommit: (selectedCommit) => set({ selectedCommit, selectedCommitFile: null }),
    selectCommitFile: (selectedCommitFile) => set({ selectedCommitFile }),
    setHistorySearch: (historySearch) => {
      set({ historySearch, historyDone: false });
      void get().loadHistory(true).catch(() => {});
    },
    setCompare: (compare) => {
      set({ compare, historyDone: false, selectedCommit: null });
      void get().loadHistory(true).catch(() => {});
    },
    setDraft: (patch) => {
      const path = get().path;
      if (!path) return;
      set((s) => ({ drafts: { ...s.drafts, [path]: { ...(s.drafts[path] ?? emptyDraft), ...patch } } }));
    },
    clearDraft: () => {
      const path = get().path;
      if (!path) return;
      set((s) => ({ drafts: { ...s.drafts, [path]: emptyDraft } }));
    },
    setBusy: (busy) => set({ busy }),
    markFetched: () => {
      const path = get().path;
      if (path) set((s) => ({ lastFetched: { ...s.lastFetched, [path]: Date.now() / 1000 } }));
    },
  };
});

export function useDraft(): CommitDraft {
  return useRepo((s) => (s.path ? (s.drafts[s.path] ?? emptyDraft) : emptyDraft));
}

/** Current branch object (local), if any. */
export function useCurrentBranch(): Branch | undefined {
  return useRepo((s) => s.branches.find((b) => b.isCurrent && !b.isRemote));
}

export function defaultRemote(info: RepositoryInfo | null): string | null {
  if (!info || info.remotes.length === 0) return null;
  return info.remotes.find((r) => r.name === "origin")?.name ?? info.remotes[0].name;
}
