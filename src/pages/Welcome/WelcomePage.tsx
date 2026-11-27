import { useEffect, useState } from "react";
import { Download, FolderPlus, Lock, PlusSquare, BookMarked, RefreshCw } from "lucide-react";
import { useApp } from "@/store/app";
import { openAddRepo, openClone, openCreateRepo, openSignIn } from "@/store/commands";
import { github } from "@/services/github";
import { git as gitApi } from "@/services/git";
import { useAsync } from "@/hooks/useAsync";
import { FilterList } from "@/components/common/FilterList";
import { Avatar } from "@/components/common/Avatar";
import { LoadingPane } from "@/components/common/Spinner";
import { toast } from "@/store/ui";
import { reportError } from "@/store/actions";
import type { GitHubRepository } from "@/types";

/** First-run onboarding: welcome → sign in (optional) → configure Git. */
export function Onboarding() {
  const [step, setStep] = useState<"welcome" | "git">("welcome");
  const accounts = useApp((s) => s.accounts);
  const complete = useApp((s) => s.completeOnboarding);

  useEffect(() => {
    if (accounts.length > 0 && step === "welcome") setStep("git");
  }, [accounts.length, step]);

  return (
    <div className="flex min-h-0 flex-1 overflow-auto bg-bg">
      <div className="m-auto flex w-full max-w-[880px] items-center gap-12 p-10">
        <div className="flex-1">
          {step === "welcome" ? (
            <>
              <h1 className="mb-2 text-[28px] font-light">Welcome to Gitvora</h1>
              <p className="mb-6 text-[14px] text-fg-muted">
                Gitvora is a friendly way to work with Git on Linux. Sign in to work with your GitHub repositories, or skip this step to use any Git remote.
              </p>
              <div className="flex flex-col gap-2" style={{ maxWidth: 360 }}>
                <button type="button" className="btn btn-primary h-[32px]" onClick={() => void openSignIn(false)}>
                  Sign in to GitHub.com
                </button>
                <button type="button" className="btn h-[32px]" onClick={() => void openSignIn(true)}>
                  Sign in to GitHub Enterprise
                </button>
                <button type="button" className="btn-link mt-2 self-start" onClick={() => setStep("git")}>
                  Skip this step
                </button>
              </div>
            </>
          ) : (
            <ConfigureGit onDone={() => void complete()} />
          )}
        </div>
        <img src="/gitvora.svg" alt="" className="hidden w-[220px] opacity-90 md:block" draggable={false} />
      </div>
    </div>
  );
}

function ConfigureGit({ onDone }: { onDone: () => void }) {
  const accounts = useApp((s) => s.accounts);
  const cfg = useAsync(() => gitApi.globalConfig(), []);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!cfg.data) return;
    setName(cfg.data.userName ?? accounts[0]?.name ?? accounts[0]?.login ?? "");
    setEmail(cfg.data.userEmail ?? accounts[0]?.email ?? "");
  }, [cfg.data, accounts]);

  const unchanged = cfg.data && name === (cfg.data.userName ?? "") && email === (cfg.data.userEmail ?? "");

  const save = async () => {
    setSaving(true);
    try {
      if (cfg.data?.userName !== name) await gitApi.setConfig("user.name", name, "global");
      if (cfg.data?.userEmail !== email) await gitApi.setConfig("user.email", email, "global");
      toast({ kind: "success", title: "Git configured" });
      onDone();
    } catch (e) {
      reportError("Configure Git", e);
    } finally {
      setSaving(false);
    }
  };

  if (cfg.loading) return <LoadingPane />;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void (unchanged ? onDone() : save());
      }}
    >
      <h1 className="mb-2 text-[28px] font-light">Configure Git</h1>
      <p className="mb-6 text-[14px] text-fg-muted">
        This identity is used for the commits you create. It is saved in your global Git configuration (~/.gitconfig) and is visible to anyone who can see your commits.
      </p>
      <div style={{ maxWidth: 360 }}>
        <label className="mb-3 block">
          <span className="label">Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your Name" />
        </label>
        <label className="mb-4 block">
          <span className="label">Email</span>
          <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" type="email" />
        </label>
        {cfg.data?.userName && <p className="hint mb-4">Your existing Git configuration was detected. Changing it updates ~/.gitconfig.</p>}
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={saving || !name.trim() || !email.trim()}>
            {unchanged ? "Continue" : "Save and finish"}
          </button>
          <button type="button" className="btn" onClick={onDone}>
            Skip
          </button>
        </div>
      </div>
    </form>
  );
}

/** "Let's get started" screen shown when no repository is selected. */
export function GetStarted() {
  const accounts = useApp((s) => s.accounts);
  return (
    <div className="flex min-h-0 flex-1 overflow-auto bg-bg">
      <div className="m-auto flex w-full max-w-[980px] gap-10 p-10">
        <div className="flex-1">
          <h1 className="mb-1 text-[28px] font-light">Let's get started!</h1>
          <p className="mb-6 text-[14px] text-fg-muted">Add a repository to Gitvora to start collaborating.</p>
          <div className="flex flex-col gap-2">
            <StartAction icon={<Download size={18} />} label="Clone a repository from the Internet…" onClick={() => void openClone()} />
            <StartAction icon={<PlusSquare size={18} />} label="Create a new repository on your local drive…" onClick={() => void openCreateRepo()} />
            <StartAction icon={<FolderPlus size={18} />} label="Add an existing repository from your local drive…" onClick={() => void openAddRepo()} />
          </div>
          <p className="mt-6 text-fg-muted">
            <span className="font-semibold">Pro tip:</span> you can drag and drop a repository folder onto this window to add it.
          </p>
        </div>
        <div className="flex h-[440px] w-[400px] flex-none flex-col overflow-hidden rounded-[6px] border border-line">
          {accounts.length > 0 ? <AccountRepositories /> : <SignInPrompt />}
        </div>
      </div>
    </div>
  );
}

function StartAction({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" className="flex items-center gap-3 rounded-[6px] border border-line bg-bg-alt px-4 py-3 text-left text-[13px] hover:border-accent hover:bg-accent-subtle" onClick={onClick}>
      <span className="text-accent">{icon}</span>
      {label}
    </button>
  );
}

function SignInPrompt() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <BookMarked size={36} className="text-fg-subtle" />
      <div className="text-[14px] font-semibold">Sign in to see your repositories</div>
      <p className="text-fg-muted">Clone repositories from your GitHub account with one click.</p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" onClick={() => void openSignIn(false)}>
          Sign in to GitHub.com
        </button>
        <button type="button" className="btn" onClick={() => void openSignIn(true)}>
          Enterprise
        </button>
      </div>
    </div>
  );
}

function AccountRepositories() {
  const accounts = useApp((s) => s.accounts);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const repos = useAsync(() => (accountId ? github.repositories(accountId) : Promise.resolve([])), [accountId]);
  const account = accounts.find((a) => a.id === accountId);
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-[36px] flex-none items-center gap-2 border-b border-line bg-bg-alt px-3">
        {account && <Avatar name={account.login} url={account.avatarUrl} size={18} />}
        {accounts.length > 1 ? (
          <select className="select flex-1" value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Account">
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.login} ({new URL(a.webUrl).host})
              </option>
            ))}
          </select>
        ) : (
          <span className="flex-1 font-semibold">Your repositories</span>
        )}
        <button type="button" className="btn btn-icon" onClick={repos.reload} aria-label="Refresh" data-tooltip="Refresh">
          <RefreshCw size={13} className={repos.loading ? "animate-spin" : ""} />
        </button>
      </div>
      {repos.loading && !repos.data ? (
        <LoadingPane label="Loading repositories…" />
      ) : repos.error ? (
        <div className="p-4 text-danger">{repos.error.message}</div>
      ) : (
        <FilterList<GitHubRepository>
          groups={[{ id: "all", label: "", items: repos.data ?? [] }]}
          getKey={(r) => r.fullName}
          getText={(r) => r.fullName}
          placeholder="Filter your repositories"
          emptyText="No repositories found."
          onSelect={(r) => void openClone(r.cloneUrl)}
          renderItem={(r) => (
            <div className="flex min-w-0 flex-1 items-center gap-2 py-1">
              {r.private ? <Lock size={13} className="flex-none opacity-70" /> : <BookMarked size={13} className="flex-none opacity-70" />}
              <span className="truncate">{r.fullName}</span>
            </div>
          )}
        />
      )}
    </div>
  );
}
