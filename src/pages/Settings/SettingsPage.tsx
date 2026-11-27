import { useEffect, useState } from "react";
import { X, Monitor, Moon, Sun, Users, Plug, GitBranch, Palette, MessageSquareWarning, Keyboard, Wrench, RotateCcw } from "lucide-react";
import clsx from "clsx";
import { useApp } from "@/store/app";
import { useUi, toast } from "@/store/ui";
import { git, credentials } from "@/services/git";
import { github } from "@/services/github";
import { system, pickFolder } from "@/services/filesystem";
import { toAppError } from "@/services/ipc";
import { useAsync } from "@/hooks/useAsync";
import { openSignIn } from "@/store/commands";
import { confirmAction } from "@/components/common/ConfirmDialog";
import { Avatar } from "@/components/common/Avatar";
import { Checkbox } from "@/components/common/Checkbox";
import { Spinner } from "@/components/common/Spinner";
import { SHORTCUTS, displayAccelerator, eventToAccelerator, resolveShortcut } from "@/utils/shortcuts";
import { formatBytes, relativeTime } from "@/utils/time";
import * as actions from "@/store/actions";
import type { Preferences, AccountStatus } from "@/types";

const SECTIONS = [
  { id: "accounts", label: "Accounts", icon: Users },
  { id: "integrations", label: "Integrations", icon: Plug },
  { id: "git", label: "Git", icon: GitBranch },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "prompts", label: "Prompts", icon: MessageSquareWarning },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard },
  { id: "advanced", label: "Advanced", icon: Wrench },
];

export function SettingsPage() {
  const section = useUi((s) => s.settingsSection);
  const close = useUi((s) => s.closeSettings);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && useUi.getState().dialogs.length === 0) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <div className="absolute inset-0 z-40 flex bg-bg" role="dialog" aria-label="Settings">
      <nav className="flex w-[210px] flex-none flex-col border-r border-line bg-bg-alt py-3">
        <h1 className="mb-3 px-4 text-[16px] font-semibold">Settings</h1>
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={clsx("mx-2 flex items-center gap-2 rounded-[6px] px-3 py-1.5 text-left", section === id ? "bg-active text-active-fg" : "hover:bg-hover")}
            onClick={() => useUi.setState({ settingsSection: id })}
            aria-current={section === id}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </nav>
      <div className="relative min-w-0 flex-1 overflow-auto">
        <button type="button" className="btn btn-icon absolute right-3 top-3" onClick={close} aria-label="Close settings" data-tooltip="Close (Esc)">
          <X size={16} />
        </button>
        <div className="mx-auto max-w-[720px] p-8">
          {section === "accounts" && <AccountsSection />}
          {section === "integrations" && <IntegrationsSection />}
          {section === "git" && <GitSection />}
          {section === "appearance" && <AppearanceSection />}
          {section === "prompts" && <PromptsSection />}
          {section === "shortcuts" && <ShortcutsSection />}
          {section === "advanced" && <AdvancedSection />}
        </div>
      </div>
    </div>
  );
}

function H({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="mb-4">
      <h2 className="text-[18px] font-semibold">{children}</h2>
      {sub && <p className="mt-1 text-fg-muted">{sub}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-2 border-b border-line pb-1 font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function usePrefs(): [Preferences, (p: Partial<Preferences>) => void] {
  const prefs = useApp((s) => s.preferences)!;
  const save = useApp((s) => s.savePreferences);
  return [prefs, (p) => void save(p).catch((e) => actions.reportError("Save settings", e))];
}

// ------------------------------------------------------------------ accounts

function AccountsSection() {
  const accounts = useApp((s) => s.accounts);
  const [prefs, save] = usePrefs();
  const [statuses, setStatuses] = useState<Record<string, AccountStatus>>({});
  const [checking, setChecking] = useState(false);
  const [clientId, setClientId] = useState(prefs.githubClientId);

  const check = async () => {
    setChecking(true);
    try {
      const list = await github.checkAccounts();
      setStatuses(Object.fromEntries(list.map((s) => [s.accountId, s])));
      await useApp.getState().reload();
    } catch (e) {
      actions.reportError("Check accounts", e);
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    if (accounts.length > 0) void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signOut = async (id: string, login: string) => {
    const { ok } = await confirmAction({
      title: "Sign out",
      message: `Sign out of ${login}? The access token is removed from your keyring. To fully revoke it, also remove it from your account's settings on the website.`,
      confirmLabel: "Sign out",
    });
    if (!ok) return;
    try {
      await github.signOut(id);
      await useApp.getState().reload();
      toast({ kind: "success", title: `Signed out of ${login}` });
    } catch (e) {
      actions.reportError("Sign out", e);
    }
  };

  const statusLabel: Record<string, string> = {
    ok: "Connected",
    missingToken: "Token missing — sign in again",
    invalid: "Token expired or revoked — sign in again",
    offline: "Could not reach server",
    keyringUnavailable: "System keyring unavailable",
  };

  return (
    <>
      <H sub="Accounts are used to clone, publish, push and work with pull requests. Tokens are stored in your system keyring.">Accounts</H>
      {accounts.length === 0 && <div className="mb-4 rounded-[6px] border border-line p-4 text-fg-muted">You are not signed in to any accounts.</div>}
      {accounts.map((a) => {
        const st = statuses[a.id];
        return (
          <div key={a.id} className="mb-2 flex items-center gap-3 rounded-[6px] border border-line p-3">
            <Avatar name={a.login} url={a.avatarUrl} size={36} />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">
                {a.name || a.login} <span className="font-normal text-fg-muted">@{a.login}</span>
              </div>
              <div className="text-[11px] text-fg-muted">
                {new URL(a.webUrl).host} · {a.kind === "enterprise" ? "GitHub Enterprise" : "GitHub.com"}
                {st && <span className={st.status === "ok" ? "text-success" : "text-warning"}> · {statusLabel[st.status]}</span>}
              </div>
            </div>
            <button type="button" className="btn" onClick={() => void actions.openUrl(`${a.webUrl}/settings/applications`)}>
              Manage access…
            </button>
            <button type="button" className="btn" onClick={() => void signOut(a.id, a.login)}>
              Sign out
            </button>
          </div>
        );
      })}
      <div className="mb-8 mt-3 flex gap-2">
        <button type="button" className="btn btn-primary" onClick={() => void openSignIn(false)}>
          Sign in to GitHub.com
        </button>
        <button type="button" className="btn" onClick={() => void openSignIn(true)}>
          Sign in to GitHub Enterprise
        </button>
        {accounts.length > 0 && (
          <button type="button" className="btn ml-auto" onClick={() => void check()} disabled={checking}>
            {checking && <Spinner size={12} />} Check connection
          </button>
        )}
      </div>
      <Section title="Other hosting providers">
        <p className="mb-3 text-fg-muted">
          GitLab, Bitbucket and self-hosted servers work through Git directly. When a server asks for a username and password (or access token), Gitvora asks you and can
          save the answer in your system keyring. SSH remotes use your SSH keys; Gitvora asks for key passphrases and new host keys when needed.
        </p>
        <SavedCredentials />
      </Section>
      <Section title="OAuth application (advanced)">
        <p className="mb-2 text-fg-muted">
          Browser sign-in uses the OAuth device flow, which needs the public client id of a GitHub OAuth App with device flow enabled. Leave empty to use the built-in one.
        </p>
        <div className="flex gap-2">
          <input className="input flex-1 font-mono" value={clientId} placeholder="Iv1.0123456789abcdef" onChange={(e) => setClientId(e.target.value.trim())} />
          <button
            type="button"
            className="btn"
            disabled={clientId === prefs.githubClientId}
            onClick={async () => {
              save({ githubClientId: clientId });
              await useApp.getState().reload();
              toast({ kind: "success", title: "Client id saved" });
            }}
          >
            Save
          </button>
        </div>
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ integrations

function IntegrationsSection() {
  const [prefs, save] = usePrefs();
  const inSnap = useApp((s) => s.inSnap);
  const editors = useAsync(() => system.detectEditors(), []);
  return (
    <>
      <H>Integrations</H>
      <Section title="External editor">
        <select className="select mb-2 w-[320px]" value={prefs.editor} onChange={(e) => save({ editor: e.target.value })}>
          <option value="system">System default application</option>
          <option value="choose">Ask with the system app chooser</option>
          {editors.data?.map((ed) => (
            <option key={ed.id} value={ed.id}>
              {ed.name}
            </option>
          ))}
          <option value="custom">Custom command…</option>
        </select>
        {editors.loading && <Spinner size={12} className="ml-2 inline" />}
        {prefs.editor === "custom" && (
          <div className="mt-2">
            <input
              className="input font-mono"
              defaultValue={prefs.customEditorCommand}
              placeholder='code --new-window "%p"'
              onBlur={(e) => e.target.value !== prefs.customEditorCommand && save({ customEditorCommand: e.target.value })}
            />
            <p className="hint mt-1">%p is replaced with the path; otherwise the path is appended. No shell is used.</p>
          </div>
        )}
        {inSnap && (
          <p className="hint mt-2">
            Inside the snap sandbox, editors installed on your system are opened through the desktop portal. “Ask with the system app chooser” lets you pick any
            installed editor.
          </p>
        )}
      </Section>
      <Section title="Merge tool">
        <input className="input mb-1 w-[320px]" defaultValue={prefs.mergeTool} placeholder="Use Git's merge.tool setting" onBlur={(e) => e.target.value.trim() !== prefs.mergeTool && save({ mergeTool: e.target.value.trim() })} />
        <p className="hint">A tool name understood by <code>git mergetool --tool</code>, e.g. meld, kdiff3, vimdiff, vscode.</p>
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ git

function GitSection() {
  const cfg = useAsync(() => git.globalConfig(), []);
  const gitInfo = useApp((s) => s.gitInfo);
  const [form, setForm] = useState({ name: "", email: "", branch: "", pull: "" });
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const all = useAsync(() => (showAll ? git.configList() : Promise.resolve([])), [showAll]);

  useEffect(() => {
    if (cfg.data) setForm({ name: cfg.data.userName ?? "", email: cfg.data.userEmail ?? "", branch: cfg.data.defaultBranch ?? "", pull: cfg.data.pullRebase ?? "" });
  }, [cfg.data]);

  const dirty =
    !!cfg.data &&
    (form.name !== (cfg.data.userName ?? "") || form.email !== (cfg.data.userEmail ?? "") || form.branch !== (cfg.data.defaultBranch ?? "") || form.pull !== (cfg.data.pullRebase ?? ""));

  const save = async () => {
    if (!cfg.data) return;
    const { ok } = await confirmAction({ title: "Update global Git configuration", message: "These values will be written to your global Git configuration (~/.gitconfig) and affect all repositories. Continue?", confirmLabel: "Save" });
    if (!ok) return;
    setSaving(true);
    try {
      if (form.name !== (cfg.data.userName ?? "")) await git.setConfig("user.name", form.name, "global");
      if (form.email !== (cfg.data.userEmail ?? "")) await git.setConfig("user.email", form.email, "global");
      if (form.branch !== (cfg.data.defaultBranch ?? "")) await git.setConfig("init.defaultBranch", form.branch, "global");
      if (form.pull !== (cfg.data.pullRebase ?? "")) await git.setConfig("pull.rebase", form.pull, "global");
      toast({ kind: "success", title: "Git configuration saved" });
      cfg.reload();
    } catch (e) {
      actions.reportError("Save Git configuration", e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <H sub="Gitvora reads your existing Git configuration and only changes it when you save here.">Git</H>
      <Section title="Author">
        <div className="mb-3 grid grid-cols-2 gap-3">
          <label>
            <span className="label">Name</span>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label>
            <span className="label">Email</span>
            <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </label>
        </div>
      </Section>
      <Section title="Defaults">
        <div className="mb-3 grid grid-cols-2 gap-3">
          <label>
            <span className="label">Default branch for new repositories</span>
            <input className="input" value={form.branch} placeholder="master (Git default)" onChange={(e) => setForm({ ...form, branch: e.target.value })} />
          </label>
          <label>
            <span className="label">Pull behaviour (pull.rebase)</span>
            <select className="select w-full" value={form.pull} onChange={(e) => setForm({ ...form, pull: e.target.value })}>
              <option value="">Not set (ask when branches diverge)</option>
              <option value="false">Merge</option>
              <option value="true">Rebase</option>
            </select>
          </label>
        </div>
        <button type="button" className="btn btn-primary" disabled={!dirty || saving} onClick={() => void save()}>
          {saving && <Spinner size={12} />} Save
        </button>
      </Section>
      <Section title="Git installation">
        <div className="selectable text-fg-muted">
          {gitInfo ? (
            <>
              Git {gitInfo.version} at <code>{gitInfo.path}</code>
            </>
          ) : (
            "Git was not found."
          )}
        </div>
        {cfg.data?.credentialHelper && (
          <div className="mt-1 text-fg-muted">
            Credential helper: <code>{cfg.data.credentialHelper}</code>
          </div>
        )}
        {cfg.data?.gpgSign === "true" && <div className="mt-1 text-fg-muted">Commit signing is enabled (commit.gpgsign).</div>}
      </Section>
      <Section title="Configuration inspector">
        {!showAll ? (
          <button type="button" className="btn" onClick={() => setShowAll(true)}>
            Show all configuration values
          </button>
        ) : (
          <div className="max-h-[300px] overflow-auto rounded border border-line font-mono text-[11px]">
            {all.data?.map((e, i) => (
              <div key={i} className="flex gap-2 border-b border-line px-2 py-0.5 last:border-b-0" title={e.origin}>
                <span className="w-[56px] flex-none text-fg-muted">{e.scope}</span>
                <span className="w-[220px] flex-none truncate">{e.key}</span>
                <span className="selectable truncate text-fg-muted">{e.value}</span>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ appearance

function AppearanceSection() {
  const [prefs, save] = usePrefs();
  const themes = [
    { id: "light", label: "Light", icon: Sun },
    { id: "dark", label: "Dark", icon: Moon },
    { id: "system", label: "System", icon: Monitor },
  ] as const;
  return (
    <>
      <H>Appearance</H>
      <Section title="Theme">
        <div className="flex gap-3">
          {themes.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={clsx("flex w-[130px] flex-col items-center gap-2 rounded-[6px] border-2 p-3", prefs.theme === id ? "border-accent" : "border-line hover:border-line-strong")}
              onClick={() => save({ theme: id })}
              aria-pressed={prefs.theme === id}
            >
              <div
                className="h-[60px] w-full rounded border border-line"
                style={{
                  background: id === "light" ? "linear-gradient(#24292e 0 22%, #fff 22%)" : id === "dark" ? "linear-gradient(#1f2428 0 22%, #24292e 22%)" : "linear-gradient(90deg, #fff 50%, #24292e 50%)",
                }}
              />
              <span className="flex items-center gap-1">
                <Icon size={13} /> {label}
              </span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Window">
        <Checkbox checked={prefs.nativeTitleBar} onChange={(v) => save({ nativeTitleBar: v })} label="Use the system title bar (takes effect after restart)" />
      </Section>
      <Section title="Zoom">
        <div className="flex items-center gap-3">
          <input type="range" min={0.8} max={1.5} step={0.1} value={prefs.uiScale} onChange={(e) => save({ uiScale: Number(e.target.value) })} className="w-[240px]" />
          <span className="tabular-nums">{Math.round(prefs.uiScale * 100)}%</span>
        </div>
      </Section>
      <Section title="Diffs">
        <div className="mb-2 flex items-center gap-3">
          <span className="w-[120px]">Default view</span>
          <select className="select" value={prefs.diffView} onChange={(e) => save({ diffView: e.target.value as "unified" | "split" })}>
            <option value="unified">Unified</option>
            <option value="split">Split</option>
          </select>
        </div>
        <div className="mb-2 flex items-center gap-3">
          <span className="w-[120px]">Tab size</span>
          <select className="select" value={prefs.diffTabSize} onChange={(e) => save({ diffTabSize: Number(e.target.value) })}>
            {[2, 4, 8].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Checkbox checked={prefs.diffWrap} onChange={(v) => save({ diffWrap: v })} label="Wrap long lines" />
          <Checkbox checked={prefs.diffIgnoreWhitespace} onChange={(v) => save({ diffIgnoreWhitespace: v })} label="Hide whitespace changes" />
        </div>
      </Section>
      <Section title="Privacy">
        <Checkbox
          checked={prefs.loadAvatars}
          onChange={(v) => save({ loadAvatars: v })}
          label="Show commit author avatars from GitHub (for repositories hosted on GitHub; sends author emails to avatars.githubusercontent.com)"
        />
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ prompts

function PromptsSection() {
  const [prefs, save] = usePrefs();
  return (
    <>
      <H sub="Show a confirmation dialog before…">Prompts</H>
      <div className="flex flex-col gap-2">
        <Checkbox checked={prefs.confirmDiscard} onChange={(v) => save({ confirmDiscard: v })} label="Discarding changes" />
        <Checkbox checked={prefs.confirmForcePush} onChange={(v) => save({ confirmForcePush: v })} label="Force pushing" />
        <Checkbox checked={prefs.confirmRemoveRepository} onChange={(v) => save({ confirmRemoveRepository: v })} label="Removing a repository from the list" />
        <Checkbox checked={prefs.confirmUndoCommit} onChange={(v) => save({ confirmUndoCommit: v })} label="Undoing an unpushed commit" />
      </div>
      <p className="hint mt-4">Operations that could lose work that isn't saved anywhere else (deleting unmerged branches, dropping stashes, aborting merges) always ask.</p>
    </>
  );
}

// ------------------------------------------------------------------ shortcuts

function ShortcutsSection() {
  const [prefs, save] = usePrefs();
  const [recording, setRecording] = useState<string | null>(null);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setRecording(null);
      const acc = eventToAccelerator(e);
      if (!acc || !acc.includes("+")) return;
      const conflict = SHORTCUTS.find((s) => s.id !== recording && resolveShortcut(s.id, prefs.shortcuts) === acc);
      if (conflict) {
        toast({ kind: "warning", title: "Shortcut already in use", message: `${displayAccelerator(acc)} is used by “${conflict.label}”.` });
        return;
      }
      save({ shortcuts: { ...prefs.shortcuts, [recording]: acc } });
      setRecording(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, prefs.shortcuts, save]);

  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <>
      <H sub="Click a shortcut to change it. Press Escape to cancel.">Keyboard shortcuts</H>
      {groups.map((g) => (
        <Section key={g} title={g}>
          {SHORTCUTS.filter((s) => s.group === g).map((s) => {
            const custom = prefs.shortcuts[s.id];
            return (
              <div key={s.id} className="flex items-center gap-2 py-1">
                <span className="flex-1">{s.label}</span>
                <button type="button" className={clsx("btn min-w-[150px] font-mono text-[11px]", recording === s.id && "!border-accent")} onClick={() => setRecording(s.id)}>
                  {recording === s.id ? "Press keys…" : displayAccelerator(resolveShortcut(s.id, prefs.shortcuts))}
                </button>
                <button
                  type="button"
                  className="btn btn-icon"
                  disabled={!custom}
                  aria-label="Reset to default"
                  data-tooltip="Reset to default"
                  onClick={() => {
                    const next = { ...prefs.shortcuts };
                    delete next[s.id];
                    save({ shortcuts: next });
                  }}
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            );
          })}
        </Section>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ advanced

function AdvancedSection() {
  const [prefs, save] = usePrefs();
  const diag = useAsync(() => system.diagnostics(), []);
  const [log, setLog] = useState<string | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const d = diag.data;

  const checkUpdates = async () => {
    setChecking(true);
    try {
      const u = await system.checkForUpdates();
      if (u.managedBy === "snap") setUpdate(`Installed from the Snap Store — updates are installed automatically by snapd. Latest release: ${u.latest ?? "unknown"}.`);
      else if (u.updateAvailable) setUpdate(`Gitvora ${u.latest} is available (you have ${u.current}).`);
      else setUpdate(u.latest ? `You're up to date (${u.current}).` : "No releases have been published yet.");
    } catch (e) {
      setUpdate(`Could not check for updates: ${toAppError(e).message}`);
    } finally {
      setChecking(false);
    }
  };

  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
    <div className="flex gap-3 border-b border-line py-1 last:border-b-0">
      <span className="w-[160px] flex-none text-fg-muted">{k}</span>
      <span className="selectable min-w-0 flex-1 break-all">{v}</span>
    </div>
  );

  return (
    <>
      <H>Advanced</H>
      <Section title="Updates">
        <Checkbox checked={prefs.checkForUpdates} onChange={(v) => save({ checkForUpdates: v })} label="Check for new versions on startup (at most once a day)" />
        <div className="mt-2 flex items-center gap-3">
          <button type="button" className="btn" onClick={() => void checkUpdates()} disabled={checking}>
            {checking && <Spinner size={12} />} Check now
          </button>
          {prefs.lastUpdateCheck > 0 && <span className="text-[11px] text-fg-muted">Last checked {relativeTime(prefs.lastUpdateCheck)}</span>}
        </div>
        {update && <div className="banner banner-info mt-2">{update}</div>}
      </Section>
      <Section title="Diagnostics">
        {!d ? (
          <Spinner />
        ) : (
          <div className="text-[12px]">
            <Row k="Gitvora" v={d.appVersion} />
            <Row k="Tauri" v={d.tauriVersion} />
            <Row k="Git" v={d.gitVersion ? `${d.gitVersion} (${d.gitPath})` : "Not found — install git with your package manager"} />
            <Row k="Git LFS" v={d.gitLfsVersion ?? "Not installed"} />
            <Row k="Operating system" v={`${d.os} · kernel ${d.kernel}`} />
            <Row k="Desktop" v={`${d.desktop} · ${d.sessionType}`} />
            <Row k="Package" v={d.snap ?? "Not running as a snap"} />
            <Row k="System keyring" v={d.keyringAvailable ? "Available" : "Unavailable — signing in will not work"} />
            <Row k="Settings file" v={d.stateFile} />
            <Row k="Repositories" v={`${d.repositoryCount} · accounts: ${d.accountCount}`} />
            <Row k="Log folder" v={d.logDir} />
            <Row k="Cache" v={`${d.cacheDir} (${formatBytes(d.cacheSize)})`} />
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            className="btn"
            onClick={() =>
              d &&
              void actions.copyText(
                Object.entries(d)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join("\n"),
                "Diagnostics copied",
              )
            }
          >
            Copy diagnostics
          </button>
          <button type="button" className="btn" onClick={() => void system.readLog(400).then(setLog)}>
            Show recent log
          </button>
          <button type="button" className="btn" onClick={() => void system.openLogFolder().catch((e) => actions.reportError("Open logs", e))}>
            Open log folder
          </button>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await system.clearCache();
              toast({ kind: "success", title: "Cache cleared" });
              diag.reload();
            }}
          >
            Clear cache
          </button>
        </div>
        {log !== null && <pre className="selectable mt-3 max-h-[300px] overflow-auto rounded border border-line bg-bg-alt p-2 font-mono text-[11px]">{log || "The log is empty."}</pre>}
      </Section>
      <Section title="Repositories">
        <div className="flex items-center gap-2">
          <span className="flex-1 text-fg-muted">Default folder for cloned and new repositories: {prefs.defaultCloneDir || "automatic"}</span>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const p = await pickFolder("Default repository folder", prefs.defaultCloneDir);
              if (p) save({ defaultCloneDir: p });
            }}
          >
            Choose…
          </button>
        </div>
      </Section>
    </>
  );
}

function SavedCredentials() {
  const list = useAsync(() => credentials.saved(), []);
  if (!list.data || list.data.length === 0) return <p className="hint">No Git credentials are saved.</p>;
  return (
    <div className="rounded-[6px] border border-line">
      {list.data.map((key) => (
        <div key={key} className="flex items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0">
          <span className="flex-1 font-mono text-[12px]">{key}</span>
          <button
            type="button"
            className="btn h-[22px]"
            onClick={async () => {
              try {
                await credentials.remove(key);
                list.reload();
                toast({ kind: "success", title: `Removed saved credentials for ${key}` });
              } catch (e) {
                actions.reportError("Remove credentials", e);
              }
            }}
          >
            Remove
          </button>
        </div>
      ))}
    </div>
  );
}
