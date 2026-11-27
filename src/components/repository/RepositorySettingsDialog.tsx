import { useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import clsx from "clsx";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { confirmAction } from "@/components/common/ConfirmDialog";
import { promptText } from "@/components/common/PromptDialog";
import { useRepo } from "@/store/repo";
import { toast } from "@/store/ui";
import { git, repositories } from "@/services/git";
import { toAppError } from "@/services/ipc";
import { useAsync } from "@/hooks/useAsync";
import * as actions from "@/store/actions";

type Tab = "remotes" | "ignore" | "config" | "info";

export function RepositorySettingsDialog({ onClose, initialTab }: { onClose: () => void; initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab ?? "remotes");
  const tabs: [Tab, string][] = [
    ["remotes", "Remotes"],
    ["ignore", "Ignored files"],
    ["config", "Git config"],
    ["info", "Information"],
  ];
  return (
    <Dialog title="Repository settings" onClose={onClose} width={640} bodyClassName="flex h-[440px] p-0" footer={<button type="button" className="btn btn-primary" onClick={onClose}>Done</button>}>
      <nav className="w-[150px] flex-none border-r border-line bg-bg-alt py-2" role="tablist" aria-orientation="vertical">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={clsx("block w-full px-4 py-1.5 text-left", tab === id ? "bg-active text-active-fg" : "hover:bg-hover")} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-auto p-4">
        {tab === "remotes" && <RemotesTab />}
        {tab === "ignore" && <IgnoreTab />}
        {tab === "config" && <ConfigTab />}
        {tab === "info" && <InfoTab />}
      </div>
    </Dialog>
  );
}

function RemotesTab() {
  const repo = useRepo((s) => s.path)!;
  const remotes = useAsync(() => git.remotes(repo), [repo]);
  const [error, setError] = useState<string | null>(null);
  const after = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      remotes.reload();
      await useRepo.getState().refreshInfo();
    } catch (e) {
      setError(toAppError(e).message);
    }
  };
  return (
    <div>
      <DialogError error={error} />
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">Remotes</h2>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            const name = await promptText({ title: "Add remote", label: "Name", initial: remotes.data?.length ? "upstream" : "origin", confirmLabel: "Next" });
            if (!name) return;
            const url = await promptText({ title: `Add remote “${name}”`, label: "URL", placeholder: "https://… or git@…", confirmLabel: "Add remote" });
            if (url) await after(() => git.addRemote(repo, name, url));
          }}
        >
          <Plus size={13} /> Add remote
        </button>
      </div>
      {remotes.data?.length === 0 && <div className="rounded border border-line p-4 text-center text-fg-muted">This repository has no remotes.</div>}
      {remotes.data?.map((r) => (
        <div key={r.name} className="mb-2 rounded-[6px] border border-line p-3">
          <div className="mb-1 flex items-center gap-2">
            <span className="flex-1 font-semibold">{r.name}</span>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Edit URL"
              data-tooltip="Edit URL"
              onClick={async () => {
                const url = await promptText({ title: `Edit ${r.name}`, label: "URL", initial: r.fetchUrl, confirmLabel: "Save" });
                if (url && url !== r.fetchUrl) await after(() => git.setRemoteUrl(repo, r.name, url));
              }}
            >
              <Pencil size={13} />
            </button>
            <button
              type="button"
              className="btn h-[22px] px-2"
              onClick={async () => {
                const name = await promptText({ title: `Rename ${r.name}`, label: "New name", initial: r.name, confirmLabel: "Rename" });
                if (name && name !== r.name) await after(() => git.renameRemote(repo, r.name, name));
              }}
            >
              Rename
            </button>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Remove remote"
              data-tooltip="Remove remote"
              onClick={async () => {
                const { ok } = await confirmAction({
                  title: "Remove remote",
                  message: `Remove the remote “${r.name}”? Its remote-tracking branches are deleted locally; nothing is deleted on the server.`,
                  confirmLabel: "Remove",
                  danger: true,
                });
                if (ok) await after(() => git.removeRemote(repo, r.name));
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div className="selectable truncate font-mono text-[11px] text-fg-muted" title={r.fetchUrl}>
            {r.fetchUrl}
          </div>
          {r.pushUrl !== r.fetchUrl && (
            <div className="selectable truncate font-mono text-[11px] text-fg-muted" title={r.pushUrl}>
              push: {r.pushUrl}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function IgnoreTab() {
  const repo = useRepo((s) => s.path)!;
  const content = useAsync(() => repositories.readGitignore(repo), [repo]);
  const [text, setText] = useState("");
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (content.data !== null) setText(content.data);
  }, [content.data]);
  return (
    <div className="flex h-full flex-col">
      <p className="mb-2 text-fg-muted">
        Edit <code>.gitignore</code>. Files matching these patterns won't show up as changes. This file is committed with your repository.
      </p>
      <textarea
        className="textarea min-h-0 flex-1 font-mono text-[12px]"
        value={text}
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
        }}
      />
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!dirty}
          onClick={async () => {
            try {
              await repositories.writeGitignore(repo, text);
              setDirty(false);
              toast({ kind: "success", title: ".gitignore saved" });
              await useRepo.getState().refreshStatus();
            } catch (e) {
              actions.reportError("Save .gitignore", e);
            }
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

function ConfigTab() {
  const repo = useRepo((s) => s.path)!;
  const entries = useAsync(() => git.configList(repo), [repo]);
  const local = (k: string) => entries.data?.find((e) => e.scope === "local" && e.key === k)?.value ?? "";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [useLocal, setUseLocal] = useState(false);
  useEffect(() => {
    if (!entries.data) return;
    setName(local("user.name"));
    setEmail(local("user.email"));
    setUseLocal(!!local("user.name") || !!local("user.email"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries.data]);

  const save = async () => {
    try {
      await git.setConfig("user.name", useLocal ? name : "", "local", repo);
      await git.setConfig("user.email", useLocal ? email : "", "local", repo);
      toast({ kind: "success", title: "Repository identity saved" });
      entries.reload();
      const identity = await git.identity(repo);
      useRepo.setState({ identity });
    } catch (e) {
      actions.reportError("Save configuration", e);
    }
  };

  return (
    <div>
      <h2 className="mb-2 font-semibold">Author identity for this repository</h2>
      <label className="mb-3 flex items-center gap-2">
        <input type="radio" checked={!useLocal} onChange={() => setUseLocal(false)} className="accent-[var(--c-accent)]" /> Use my global Git configuration
      </label>
      <label className="mb-3 flex items-center gap-2">
        <input type="radio" checked={useLocal} onChange={() => setUseLocal(true)} className="accent-[var(--c-accent)]" /> Use a different name and email for this repository
      </label>
      {useLocal && (
        <div className="mb-3 ml-6">
          <Field label="Name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Email">
            <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
      )}
      <button type="button" className="btn btn-primary mb-5" onClick={() => void save()}>
        Save
      </button>
      <h2 className="mb-2 font-semibold">Effective configuration</h2>
      <div className="max-h-[200px] overflow-auto rounded border border-line font-mono text-[11px]">
        {entries.data?.map((e, i) => (
          <div key={i} className="flex gap-2 border-b border-line px-2 py-0.5 last:border-b-0" title={e.origin}>
            <span className="w-[50px] flex-none text-fg-muted">{e.scope}</span>
            <span className="w-[200px] flex-none truncate">{e.key}</span>
            <span className="selectable truncate text-fg-muted">{e.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function InfoTab() {
  const info = useRepo((s) => s.info);
  if (!info) return null;
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="flex gap-3 border-b border-line py-1.5 last:border-b-0">
      <span className="w-[140px] flex-none text-fg-muted">{label}</span>
      <span className="selectable min-w-0 flex-1 break-words">{children}</span>
    </div>
  );
  return (
    <div>
      <Row label="Path">{info.path}</Row>
      <Row label="Git directory">{info.gitDir}</Row>
      <Row label="Shallow clone">{info.shallow ? "Yes" : "No"}</Row>
      <Row label="Git hooks">{info.hasHooks ? "Active hooks are installed and will run on commit / push." : "No active hooks"}</Row>
      <Row label="Git LFS">
        {info.lfs.used ? (info.lfs.installed ? `In use (${info.lfs.trackedFiles ?? 0} tracked files) — ${info.lfs.version}` : "Used by this repository, but git-lfs is not installed") : info.lfs.installed ? "Not used" : "Not installed"}
      </Row>
      <Row label="Worktrees">{info.worktrees.length}</Row>
      <Row label="Submodules">
        {info.submodules.length === 0
          ? "None"
          : info.submodules.map((s) => (
              <div key={s.path}>
                <code>{s.path}</code> — {s.state}
                {s.describe ? ` (${s.describe})` : ""}
              </div>
            ))}
      </Row>
    </div>
  );
}
