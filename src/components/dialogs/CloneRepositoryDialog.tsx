import { useEffect, useMemo, useState } from "react";
import { BookMarked, Lock, GitFork, RefreshCw } from "lucide-react";
import clsx from "clsx";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { FilterList } from "@/components/common/FilterList";
import { LoadingPane } from "@/components/common/Spinner";
import { useApp } from "@/store/app";
import { useUi } from "@/store/ui";
import { repositories } from "@/services/git";
import { github } from "@/services/github";
import { pickFolder, system } from "@/services/filesystem";
import { newOpId, toAppError } from "@/services/ipc";
import { useAsync } from "@/hooks/useAsync";
import { cloneDirName, joinPath } from "@/utils/path";
import { openSignIn } from "@/store/commands";
import type { GitHubRepository } from "@/types";

type Tab = "github" | "enterprise" | "url";

export function CloneRepositoryDialog({ onClose, initialUrl }: { onClose: () => void; initialUrl?: string }) {
  const accounts = useApp((s) => s.accounts);
  const dotcom = accounts.filter((a) => a.kind === "github");
  const enterprise = accounts.filter((a) => a.kind === "enterprise");
  const [tab, setTab] = useState<Tab>(initialUrl ? "url" : dotcom.length > 0 ? "github" : enterprise.length > 0 ? "enterprise" : "url");
  const [url, setUrl] = useState(initialUrl ?? "");
  const [selected, setSelected] = useState<GitHubRepository | null>(null);
  const [parent, setParent] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [branch, setBranch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [opId, setOpId] = useState<string | null>(null);
  const progress = useUi((s) => (opId ? s.progress[opId] : undefined));

  useEffect(() => {
    void system.defaultCloneDir().then((d) => setParent((p) => p || d));
  }, []);

  const effectiveUrl = tab === "url" ? url.trim() : (selected?.cloneUrl ?? "");
  useEffect(() => {
    if (!nameTouched) setName(effectiveUrl ? cloneDirName(effectiveUrl) : "");
  }, [effectiveUrl, nameTouched]);

  const accountId = tab === "github" ? dotcom[0]?.id : tab === "enterprise" ? enterprise[0]?.id : null;
  const busy = !!opId;

  const clone = async () => {
    if (!effectiveUrl || !parent || !name) return;
    setError(null);
    const id = newOpId("clone");
    setOpId(id);
    useUi.getState().setProgress({ opId: id, title: `Cloning ${name}`, percent: null, text: "", cancellable: true });
    try {
      const entry = await repositories.clone({ url: effectiveUrl, parent, name, branch: branch.trim() || undefined, accountId: accountId ?? null, opId: id });
      useApp.getState().addRepository(entry);
      onClose();
    } catch (e) {
      const err = toAppError(e);
      if (err.kind !== "cancelled") setError(err.detail ? `${err.message}\n\n${err.detail.trim().split("\n").slice(-3).join("\n")}` : err.message);
    } finally {
      useUi.getState().clearProgress(id);
      setOpId(null);
    }
  };

  return (
    <Dialog
      title="Clone a repository"
      onClose={onClose}
      onSubmit={() => void clone()}
      width={560}
      busy={busy}
      bodyClassName="p-0"
      footer={
        <>
          {busy && (
            <button type="button" className="btn mr-auto" onClick={() => opId && void repositories.cancel(opId)}>
              Cancel clone
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !effectiveUrl || !parent || !name}>
            {busy ? "Cloning…" : "Clone"}
          </button>
        </>
      }
    >
      <div className="tab-bar" role="tablist">
        {(["github", "enterprise", "url"] as const).map((t) => (
          <button key={t} type="button" role="tab" className="tab" aria-selected={tab === t} onClick={() => !busy && setTab(t)}>
            {t === "github" ? "GitHub.com" : t === "enterprise" ? "GitHub Enterprise" : "URL"}
          </button>
        ))}
      </div>
      <div className="p-4">
        <DialogError error={error} />
        {tab === "url" ? (
          <Field label="Repository URL or GitHub username and repository" hint="e.g. https://gitlab.com/group/project.git, git@github.com:owner/repo.git or owner/repo">
            <input
              className="input"
              value={url}
              autoFocus
              disabled={busy}
              placeholder="URL or username/repository"
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => {
                // Expand owner/repo shorthand to a GitHub URL.
                if (/^[\w.-]+\/[\w.-]+$/.test(url.trim())) setUrl(`https://github.com/${url.trim()}.git`);
              }}
            />
          </Field>
        ) : (
          <AccountRepoPicker
            accountId={accountId ?? null}
            enterprise={tab === "enterprise"}
            selected={selected}
            onSelect={setSelected}
            onClose={onClose}
          />
        )}
        <Field label="Local path">
          <div className="flex gap-2">
            <input className="input flex-1" value={joinPath(parent, name)} disabled={busy} readOnly onClick={() => void choose()} />
            <button type="button" className="btn" disabled={busy} onClick={() => void choose()}>
              Choose…
            </button>
          </div>
        </Field>
        <div className="flex gap-3">
          <Field label="Folder name" className="flex-1">
            <input
              className="input"
              value={name}
              disabled={busy}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
            />
          </Field>
          <Field label="Branch (optional)" className="flex-1">
            <input className="input" value={branch} disabled={busy} placeholder="Default branch" onChange={(e) => setBranch(e.target.value)} />
          </Field>
        </div>
        {progress && (
          <div className="mt-1">
            <div className="mb-1 flex justify-between text-[11px] text-fg-muted">
              <span className="truncate">{progress.text || "Starting…"}</span>
              <span>{progress.percent ?? ""}{progress.percent !== null ? "%" : ""}</span>
            </div>
            <div className="h-1 overflow-hidden rounded bg-line">
              <div className={clsx("h-full bg-accent transition-all", progress.percent === null && "progress-indeterminate w-2/5")} style={progress.percent !== null ? { width: `${progress.percent}%` } : undefined} />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );

  async function choose() {
    const p = await pickFolder("Choose a folder to clone into", parent);
    if (p) setParent(p);
  }
}

function AccountRepoPicker({
  accountId,
  enterprise,
  selected,
  onSelect,
  onClose,
}: {
  accountId: string | null;
  enterprise: boolean;
  selected: GitHubRepository | null;
  onSelect: (r: GitHubRepository) => void;
  onClose: () => void;
}) {
  const repos = useAsync(() => (accountId ? github.repositories(accountId) : Promise.resolve([])), [accountId]);
  const groups = useMemo(() => {
    const map = new Map<string, GitHubRepository[]>();
    for (const r of repos.data ?? []) map.set(r.owner, [...(map.get(r.owner) ?? []), r]);
    return [...map.entries()].map(([owner, items]) => ({ id: owner, label: owner, items }));
  }, [repos.data]);

  if (!accountId) {
    return (
      <div className="mb-4 flex flex-col items-center gap-3 rounded-[6px] border border-line p-6 text-center">
        <div className="font-semibold">Sign in to {enterprise ? "GitHub Enterprise" : "GitHub.com"} to see your repositories</div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            onClose();
            void openSignIn(enterprise);
          }}
        >
          Sign in
        </button>
      </div>
    );
  }
  return (
    <div className="mb-4 flex h-[260px] flex-col overflow-hidden rounded-[6px] border border-line">
      {repos.loading && !repos.data ? (
        <LoadingPane label="Loading repositories…" />
      ) : repos.error ? (
        <div className="p-3 text-danger">
          {repos.error.message}{" "}
          <button type="button" className="btn-link" onClick={repos.reload}>
            Retry
          </button>
        </div>
      ) : (
        <FilterList<GitHubRepository>
          groups={groups}
          getKey={(r) => r.fullName}
          getText={(r) => r.fullName}
          selectedKey={selected?.fullName}
          placeholder="Filter your repositories"
          emptyText="No repositories found."
          rowHeight={28}
          onSelect={onSelect}
          filterExtra={
            <button type="button" className="btn btn-icon" onClick={repos.reload} aria-label="Refresh" data-tooltip="Refresh">
              <RefreshCw size={13} className={repos.loading ? "animate-spin" : ""} />
            </button>
          }
          renderItem={(r, isSel) => (
            <div className={clsx("flex min-w-0 flex-1 items-center gap-2", isSel && "font-semibold")}>
              {r.private ? <Lock size={13} className="flex-none opacity-70" /> : r.fork ? <GitFork size={13} className="flex-none opacity-70" /> : <BookMarked size={13} className="flex-none opacity-70" />}
              <span className="truncate">{r.name}</span>
              {isSel && <span className="ml-auto text-[11px]">✓</span>}
            </div>
          )}
        />
      )}
    </div>
  );
}
