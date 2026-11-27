import { useEffect, useState } from "react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { Checkbox } from "@/components/common/Checkbox";
import { Spinner } from "@/components/common/Spinner";
import { useApp } from "@/store/app";
import { useRepo } from "@/store/repo";
import { toast, useUi } from "@/store/ui";
import { github } from "@/services/github";
import { git } from "@/services/git";
import { newOpId, toAppError } from "@/services/ipc";
import { withProgress } from "@/store/actions";
import { openSignIn } from "@/store/commands";
import type { Organization } from "@/types";

/** Publish a local repository to GitHub, or add any other remote by URL. */
export function PublishRepositoryDialog({ onClose }: { onClose: () => void }) {
  const accounts = useApp((s) => s.accounts);
  const repoPath = useRepo((s) => s.path)!;
  const [tab, setTab] = useState<"github" | "other">(accounts.length > 0 ? "github" : "other");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [name, setName] = useState(repoPath.split("/").pop() ?? "");
  const [description, setDescription] = useState("");
  const [isPrivate, setPrivate] = useState(true);
  const [org, setOrg] = useState("");
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteName, setRemoteName] = useState("origin");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    github
      .organizations(accountId)
      .then(setOrgs)
      .catch(() => setOrgs([]));
  }, [accountId]);

  const account = accounts.find((a) => a.id === accountId);

  const publishGitHub = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await withProgress(`Publishing ${name}`, (opId) =>
        github.publish({ repo: repoPath, accountId, organization: org || null, name: name.trim(), description, private: isPrivate, opId }),
      );
      toast({ kind: "success", title: "Repository published", message: created.htmlUrl });
      onClose();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
      await useRepo.getState().refreshAll();
    }
  };

  const addRemote = async () => {
    setBusy(true);
    setError(null);
    try {
      await git.addRemote(repoPath, remoteName.trim(), remoteUrl.trim());
      const branch = useRepo.getState().status?.branch;
      if (branch) {
        const opId = newOpId("push");
        useUi.getState().setProgress({ opId, title: `Pushing to ${remoteName}`, percent: null, text: "", cancellable: true });
        try {
          await git.push(repoPath, remoteName.trim(), branch, true, "none", opId);
        } finally {
          useUi.getState().clearProgress(opId);
        }
      }
      toast({ kind: "success", title: `Published to ${remoteName}` });
      onClose();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
      await useRepo.getState().refreshAll();
    }
  };

  const canSubmit = tab === "github" ? !!accountId && /^[\w.-]+$/.test(name.trim()) : !!remoteUrl.trim() && !!remoteName.trim();

  return (
    <Dialog
      title="Publish repository"
      onClose={onClose}
      busy={busy}
      width={480}
      bodyClassName="p-0"
      onSubmit={() => canSubmit && void (tab === "github" ? publishGitHub() : addRemote())}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !canSubmit}>
            {busy && <Spinner size={12} />} {tab === "github" ? "Publish repository" : "Add remote and push"}
          </button>
        </>
      }
    >
      <div className="tab-bar" role="tablist">
        <button type="button" role="tab" className="tab" aria-selected={tab === "github"} onClick={() => setTab("github")}>
          GitHub
        </button>
        <button type="button" role="tab" className="tab" aria-selected={tab === "other"} onClick={() => setTab("other")}>
          Other remote
        </button>
      </div>
      <div className="p-4">
        <DialogError error={error} />
        {tab === "github" ? (
          accounts.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-4 text-center">
              <div>Sign in to GitHub to publish this repository.</div>
              <button type="button" className="btn btn-primary" onClick={() => (onClose(), void openSignIn(false))}>
                Sign in
              </button>
            </div>
          ) : (
            <>
              {accounts.length > 1 && (
                <Field label="Account">
                  <select className="select w-full" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.login} — {new URL(a.webUrl).host}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="Name">
                <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Description">
                <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
              <div className="mb-3">
                <Checkbox checked={isPrivate} onChange={setPrivate} label="Keep this code private" />
              </div>
              <Field label="Organization">
                <select className="select w-full" value={org} onChange={(e) => setOrg(e.target.value)}>
                  <option value="">None ({account?.login})</option>
                  {orgs.map((o) => (
                    <option key={o.login} value={o.login}>
                      {o.login}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )
        ) : (
          <>
            <Field label="Remote name">
              <input className="input" value={remoteName} onChange={(e) => setRemoteName(e.target.value)} />
            </Field>
            <Field label="Remote URL" hint="Create an empty repository on GitLab, Bitbucket or your own server first, then paste its URL.">
              <input className="input" value={remoteUrl} autoFocus placeholder="git@gitlab.com:group/project.git" onChange={(e) => setRemoteUrl(e.target.value)} />
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}
