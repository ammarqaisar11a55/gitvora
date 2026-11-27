import { create } from "zustand";
import type { ComponentType } from "react";

export type ToastKind = "success" | "error" | "info" | "warning";

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  detail?: string;
  actions?: ToastAction[];
  /** ms; 0 keeps it until dismissed. */
  timeout: number;
}

export interface DialogEntry {
  id: number;
  component: ComponentType<any>;
  props: Record<string, unknown>;
}

export interface ProgressEntry {
  opId: string;
  title: string;
  percent: number | null;
  text: string;
  cancellable: boolean;
}

export type Foldout = "repository" | "branch" | null;

interface UiState {
  toasts: Toast[];
  dialogs: DialogEntry[];
  progress: Record<string, ProgressEntry>;
  foldout: Foldout;
  settingsOpen: boolean;
  settingsSection: string;
  listFocused: string | null;

  toast: (t: Omit<Toast, "id" | "timeout"> & { timeout?: number }) => number;
  dismissToast: (id: number) => void;
  openDialog: (component: ComponentType<any>, props?: Record<string, unknown>) => number;
  closeDialog: (id: number) => void;
  closeTopDialog: () => void;
  setProgress: (entry: ProgressEntry) => void;
  updateProgress: (opId: string, percent: number | null, text: string) => void;
  clearProgress: (opId: string) => void;
  setFoldout: (f: Foldout) => void;
  openSettings: (section?: string) => void;
  closeSettings: () => void;
  setListFocused: (id: string | null) => void;
}

let nextId = 1;

export const useUi = create<UiState>((set, get) => ({
  toasts: [],
  dialogs: [],
  progress: {},
  foldout: null,
  settingsOpen: false,
  settingsSection: "accounts",
  listFocused: null,

  toast: (t) => {
    const id = nextId++;
    const timeout = t.timeout ?? (t.kind === "error" ? 0 : t.kind === "warning" ? 8000 : 4000);
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id, timeout }] }));
    if (timeout > 0) setTimeout(() => get().dismissToast(id), timeout);
    return id;
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  openDialog: (component, props) => {
    const id = nextId++;
    set((s) => ({ dialogs: [...s.dialogs, { id, component, props: props ?? {} }], foldout: null }));
    return id;
  },
  closeDialog: (id) => set((s) => ({ dialogs: s.dialogs.filter((d) => d.id !== id) })),
  closeTopDialog: () => set((s) => ({ dialogs: s.dialogs.slice(0, -1) })),

  setProgress: (entry) => set((s) => ({ progress: { ...s.progress, [entry.opId]: entry } })),
  updateProgress: (opId, percent, text) =>
    set((s) => (s.progress[opId] ? { progress: { ...s.progress, [opId]: { ...s.progress[opId], percent, text } } } : s)),
  clearProgress: (opId) =>
    set((s) => {
      const next = { ...s.progress };
      delete next[opId];
      return { progress: next };
    }),

  setFoldout: (foldout) => set({ foldout }),
  openSettings: (section) => set({ settingsOpen: true, settingsSection: section ?? get().settingsSection, foldout: null }),
  closeSettings: () => set({ settingsOpen: false }),
  setListFocused: (listFocused) => set({ listFocused }),
}));

export const toast = (t: Parameters<UiState["toast"]>[0]) => useUi.getState().toast(t);
export const openDialog: UiState["openDialog"] = (c, p) => useUi.getState().openDialog(c, p);
