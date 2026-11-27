import { useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import clsx from "clsx";
import { useRepo, useDraft } from "@/store/repo";
import { useUi } from "@/store/ui";
import * as actions from "@/store/actions";
import { Avatar } from "@/components/common/Avatar";
import { Checkbox } from "@/components/common/Checkbox";
import { Spinner } from "@/components/common/Spinner";
import { relativeTime } from "@/utils/time";

const SUMMARY_SOFT_LIMIT = 72;

export function CommitMessage() {
  const status = useRepo((s) => s.status);
  const identity = useRepo((s) => s.identity);
  const busy = useRepo((s) => s.busy);
  const commits = useRepo((s) => s.commits);
  const unpushed = useRepo((s) => s.unpushed);
  const info = useRepo((s) => s.info);
  const draft = useDraft();
  const setDraft = useRepo((s) => s.setDraft);
  const summaryRef = useRef<HTMLInputElement>(null);
  const [committing, setCommitting] = useState(false);

  const files = status?.files ?? [];
  const staged = files.filter((f) => f.staged);
  const conflicted = files.filter((f) => f.kind === "conflicted");
  const operation = status?.operation.kind ?? "none";
  const branch = status?.branch;
  const head = commits[0];
  const canAmend = !!head && (head.parents.length <= 1);
  const headPushed = !!head && !!status?.upstream && !unpushed.has(head.sha);
  const remoteIsGitHub = info?.remotes.some((r) => r.hosted?.kind === "gitHub" || r.hosted?.kind === "gitHubEnterprise") ?? false;

  const disabledReason = (() => {
    if (!draft.summary.trim()) return "Enter a commit summary";
    if (conflicted.length > 0) return "Resolve all conflicts before committing";
    if (staged.length === 0 && !draft.amend && operation === "none") return "Stage changes to include them in the commit";
    if (!identity?.name || !identity?.email) return "Configure your Git name and email first";
    return null;
  })();

  const doCommit = async () => {
    if (disabledReason || busy) return;
    setCommitting(true);
    await actions.commit(draft.summary, draft.description, draft.amend);
    setCommitting(false);
    summaryRef.current?.focus();
  };

  useEffect(() => {
    const onCommit = () => void doCommit();
    window.addEventListener("gitvora:commit", onCommit);
    return () => window.removeEventListener("gitvora:commit", onCommit);
  });

  // Prefill the amend message with the last commit's message.
  const toggleAmend = (amend: boolean) => {
    if (amend && head && !draft.summary && !draft.description) setDraft({ amend, summary: head.summary, description: head.body });
    else setDraft({ amend });
  };

  const target = branch ?? "detached HEAD";
  let label = draft.amend ? "Amend last commit" : operation === "merge" ? "Commit merge" : `Commit to ${target}`;
  if (!draft.amend && operation === "none" && staged.length > 0) {
    label = `Commit ${staged.length} file${staged.length === 1 ? "" : "s"} to ${target}`;
  }

  return (
    <div className="flex-none border-t border-line bg-bg-alt p-2.5">
      <div className="mb-2 flex items-center gap-2">
        <Avatar name={identity?.name ?? "?"} email={identity?.email} size={22} remote={remoteIsGitHub} />
        <input
          ref={summaryRef}
          className="input flex-1"
          placeholder={draft.amend ? "Summary of the amended commit" : "Summary (required)"}
          value={draft.summary}
          aria-label="Commit summary"
          spellCheck
          onChange={(e) => setDraft({ summary: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void doCommit();
            }
          }}
        />
      </div>
      {draft.summary.length > SUMMARY_SOFT_LIMIT && (
        <div className="mb-1 flex items-center gap-1 text-[11px] text-warning">
          <TriangleAlert size={12} /> Great commit summaries are {SUMMARY_SOFT_LIMIT} characters or fewer. Use the description for details.
        </div>
      )}
      <textarea
        className="textarea mb-2 h-[90px]"
        placeholder="Description"
        value={draft.description}
        aria-label="Commit description"
        spellCheck
        onChange={(e) => setDraft({ description: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void doCommit();
          }
        }}
      />
      <div className="mb-2 flex items-center justify-between">
        <Checkbox
          checked={draft.amend}
          disabled={!canAmend || operation !== "none"}
          onChange={toggleAmend}
          label={<span className={clsx(headPushed && draft.amend && "text-warning")}>Amend last commit</span>}
        />
        {staged.length === 0 && files.length > 0 && operation === "none" && !draft.amend && (
          <button type="button" className="btn-link text-[11px]" onClick={() => void actions.stageAll()}>
            Stage all changes
          </button>
        )}
      </div>
      {draft.amend && headPushed && (
        <div className="banner banner-warning mb-2 text-[11px]">This commit has been pushed. Amending it rewrites history and will require a force push.</div>
      )}
      {(!identity?.name || !identity?.email) && (
        <div className="banner banner-warning mb-2 text-[11px]">
          Git doesn't know who you are yet.{" "}
          <button type="button" className="btn-link" onClick={() => useUi.getState().openSettings("git")}>
            Configure your name and email
          </button>
        </div>
      )}
      <button
        type="button"
        className="btn btn-primary w-full font-semibold"
        disabled={!!disabledReason || !!busy}
        data-tooltip={disabledReason ?? "Ctrl+Enter"}
        onClick={() => void doCommit()}
      >
        {committing && <Spinner size={13} />}
        <span className="truncate">{label}</span>
      </button>
      {head && !draft.amend && operation === "none" && (Date.now() / 1000 - head.committerDate < 3600 || unpushed.has(head.sha)) && (
        <div className="mt-2 flex items-center gap-2 text-[11px] text-fg-muted">
          <span className="min-w-0 flex-1 truncate">
            Committed {relativeTime(head.committerDate)} — <span className="text-fg">{head.summary}</span>
          </span>
          <button type="button" className="btn h-[20px] px-2 text-[11px]" disabled={!!busy || head.parents.length > 1} onClick={() => void actions.undoLastCommit()}>
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
