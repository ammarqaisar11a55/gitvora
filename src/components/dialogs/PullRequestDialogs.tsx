import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { Checkbox } from "@/components/common/Checkbox";
import { Spinner } from "@/components/common/Spinner";
import { useRepo } from "@/store/repo";
import { toast } from "@/store/ui";
import { github } from "@/services/github";
import { git } from "@/services/git";
import { toAppError } from "@/services/ipc";
import * as actions from "@/store/actions";
import type { Commit } from "@/types";

/**
 * Create a pull request. For GitHub repositories with a signed-in account it
 * uses the API; for other hosts it opens the provider's compare page.
 */
export function CreatePullRequestDialog({ onClose }: { onClose: () => void }) {
  const repo = useRepo((s) => s.path)!;
  const status = useRepo((s) => s.status);
  const info = useRepo((s) => s.info);
  const branches = useRepo((s) => s.branches);
  const origin = info?.remotes.find((r) => r.name === "origin") ?? info?.remotes[0];
  const hosted = origin?.hosted;
  const isGitHub = hosted?.kind === "gitHub" || hosted?.kind === "gitHubEnterprise";
  const head = status?.branch ?? "";
  const remoteBranches = useMemo(
    () => branches.filter((b) => b.isRemote && b.remote === origin?.name).map((b) => b.name.slice((origin?.name.length ?? 0) + 1)).filter((b) => b !== head),
    [branches, origin, head],
  );
  const [base, setBase] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [draft, setDraft] = useState(false);
  const [commits, setCommits] = useState<Commit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const def = ["main", "master", "develop", "trunk"].find((b) => remoteBranches.includes(b)) ?? remoteBranches[0] ?? "";
    setBase((cur) => cur || def);
  }, [remoteBranches]);

  useEffect(() => {
    if (!base || !origin) return;
    git
      .log(repo, { rev: `${origin.name}/${base}..HEAD`, skip: 0, limit: 50 })
      .then((c) => {
        setCommits(c);
        if (c.length === 1) {
          setTitle((t) => t || c[0].summary);
          setBody((b) => b || c[0].body);
        } else if (c.length > 1) {
          setTitle((t) => t || head.replace(/[-_/]+/g, " ").replace(/^\w/, (m) => m.toUpperCase()));
        }
      })
      .catch(() => setCommits(null));
  }, [repo, base, origin, head]);

  const unpublished = !status?.upstream;
  const unpushed = (status?.ahead ?? 0) > 0;

  const submit = async () => {
    if (!hosted) return;
    if (!isGitHub || !origin?.accountId) {
      const url =
        hosted.kind === "gitLab"
          ? `${hosted.webUrl}/-/merge_requests/new?merge_request[source_branch]=${encodeURIComponent(head)}&merge_request[target_branch]=${encodeURIComponent(base)}`
          : hosted.kind === "bitbucket"
            ? `${hosted.webUrl}/pull-requests/new?source=${encodeURIComponent(head)}&dest=${encodeURIComponent(base)}`
            : `${hosted.webUrl}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}?expand=1`;
      await actions.openUrl(url);
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (unpublished || unpushed) await actions.push();
      const pr = await github.createPullRequest({ repo, title: title.trim(), body, head, base, draft });
      toast({ kind: "success", title: `Created pull request #${pr.number}`, actions: [{ label: "Open", run: () => void actions.openUrl(pr.htmlUrl) }] });
      void useRepo.getState().refreshPullRequests();
      onClose();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  if (!hosted) {
    return (
      <Dialog title="Create pull request" onClose={onClose} footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
        This repository has no recognised remote host. Publish it first.
      </Dialog>
    );
  }

  const viaApi = isGitHub && !!origin?.accountId;
  return (
    <Dialog
      title={hosted.kind === "gitLab" ? "Create merge request" : "Create pull request"}
      onClose={onClose}
      busy={busy}
      width={560}
      onSubmit={() => (viaApi ? title.trim() && base : base) && void submit()}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !base || (viaApi && !title.trim())}>
            {busy && <Spinner size={12} />} {viaApi ? (draft ? "Create draft pull request" : "Create pull request") : `Continue on ${hosted.host}`}
          </button>
        </>
      }
    >
      <DialogError error={error} />
      <div className="mb-3 flex items-end gap-2">
        <Field label="Base branch" className="!mb-0 flex-1">
          <select className="select w-full" value={base} onChange={(e) => setBase(e.target.value)}>
            {remoteBranches.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </Field>
        <span className="pb-1 text-fg-muted">←</span>
        <Field label="Compare branch" className="!mb-0 flex-1">
          <input className="input" value={head} disabled />
        </Field>
      </div>
      {(unpublished || unpushed) && (
        <div className="banner banner-info mb-3 text-[11px]">
          {unpublished ? `${head} will be published to ${origin?.name} first.` : `Your ${status?.ahead} unpushed commit(s) will be pushed first.`}
        </div>
      )}
      {commits && (
        <div className="mb-3 text-[11px] text-fg-muted">
          {commits.length === 0 ? `There are no commits on ${head} that aren't on ${base}.` : `${commits.length} commit${commits.length === 1 ? "" : "s"} will be included.`}
        </div>
      )}
      {viaApi ? (
        <>
          <Field label="Title">
            <input className="input" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Description">
            <textarea className="textarea h-[140px]" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Describe your changes (Markdown supported)" />
          </Field>
          <Checkbox checked={draft} onChange={setDraft} label="Create as draft" />
        </>
      ) : (
        <p className="text-fg-muted">
          {isGitHub ? "Sign in to create pull requests from Gitvora. " : ""}The pull request form will open in your browser on {hosted.host}.
        </p>
      )}
    </Dialog>
  );
}
