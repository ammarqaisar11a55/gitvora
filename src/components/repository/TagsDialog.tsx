import { useState } from "react";
import { CloudUpload, Tag as TagIcon, Trash2 } from "lucide-react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { FilterInput } from "@/components/common/FilterInput";
import { confirmAction } from "@/components/common/ConfirmDialog";
import { useRepo, defaultRemote } from "@/store/repo";
import { toast } from "@/store/ui";
import { git } from "@/services/git";
import { toAppError } from "@/services/ipc";
import * as actions from "@/store/actions";
import { relativeTime } from "@/utils/time";
import { isValidBranchName } from "@/utils/refs";

export function TagsDialog({ onClose }: { onClose: () => void }) {
  const tags = useRepo((s) => s.tags);
  const info = useRepo((s) => s.info);
  const busy = useRepo((s) => s.busy);
  const [filter, setFilter] = useState("");
  const remote = defaultRemote(info);
  const shown = tags.filter((t) => t.name.toLowerCase().includes(filter.toLowerCase()));

  const del = async (name: string) => {
    const { ok } = await confirmAction({ title: "Delete tag", message: `Delete the local tag “${name}”?`, confirmLabel: "Delete", danger: true });
    if (!ok) return;
    await actions.run("Delete tag", (r) => git.deleteTag(r, name), { success: `Deleted tag ${name}` });
    if (remote) {
      const { ok: alsoRemote } = await confirmAction({
        title: "Delete from remote too?",
        message: `Also delete “${name}” from ${remote}? Others may already be using this tag.`,
        confirmLabel: `Delete from ${remote}`,
        cancelLabel: "Keep on remote",
        danger: true,
      });
      if (alsoRemote) await actions.run("Delete remote tag", (r) => git.deleteRemoteTag(r, remote, name), { success: `Deleted ${name} from ${remote}` });
    }
  };

  return (
    <Dialog
      title="Tags"
      onClose={onClose}
      width={560}
      bodyClassName="flex h-[400px] flex-col p-0"
      footer={
        <>
          <button type="button" className="btn mr-auto" onClick={() => void import("@/store/commands").then((m) => m.openCreateTag("HEAD", "HEAD"))}>
            New tag on HEAD…
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="flex-none border-b border-line p-2">
        <FilterInput value={filter} onChange={setFilter} placeholder="Filter tags" autoFocus />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {shown.length === 0 && <div className="p-6 text-center text-fg-muted">{tags.length === 0 ? "This repository has no tags." : "No tags match."}</div>}
        {shown.map((t) => (
          <div key={t.name} className="flex items-center gap-2 border-b border-line px-3 py-1.5">
            <TagIcon size={13} className="flex-none text-fg-muted" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{t.name}</div>
              <div className="truncate text-[11px] text-fg-muted">
                {t.target.slice(0, 7)} · {t.annotated ? "annotated" : "lightweight"} · {relativeTime(t.date)} {t.message && `· ${t.message}`}
              </div>
            </div>
            {remote && (
              <button
                type="button"
                className="btn btn-icon"
                disabled={!!busy}
                aria-label={`Push ${t.name}`}
                data-tooltip={`Push to ${remote}`}
                onClick={() => void actions.run("Push tag", (r) => actions.withProgress(`Pushing ${t.name}`, (op) => git.pushTag(r, remote, t.name, op)), { success: `Pushed ${t.name} to ${remote}` })}
              >
                <CloudUpload size={14} />
              </button>
            )}
            <button type="button" className="btn btn-icon" disabled={!!busy} aria-label={`Delete ${t.name}`} data-tooltip="Delete tag" onClick={() => void del(t.name)}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

export function CreateTagDialog({ onClose, target, label }: { onClose: () => void; target: string; label: string }) {
  const tags = useRepo((s) => s.tags);
  const repo = useRepo((s) => s.path)!;
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const exists = tags.some((t) => t.name === name);
  const valid = isValidBranchName(name) && !exists;
  return (
    <Dialog
      title={<>Create a tag on <code>{label}</code></>}
      onClose={onClose}
      onSubmit={async () => {
        if (!valid) return;
        try {
          await git.createTag(repo, name, target, message || undefined);
          toast({ kind: "success", title: `Created tag ${name}` });
          await useRepo.getState().refreshTags();
          await useRepo.getState().loadHistory(true);
          onClose();
        } catch (e) {
          setError(toAppError(e).message);
        }
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            Create tag
          </button>
        </>
      }
    >
      <DialogError error={error} />
      <Field label="Name" hint={exists ? <span className="text-danger">A tag with this name already exists.</span> : undefined}>
        <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value.replace(/\s/g, "-"))} placeholder="v1.0.0" />
      </Field>
      <Field label="Message (optional)" hint="Adding a message creates an annotated tag.">
        <textarea className="textarea h-[80px]" value={message} onChange={(e) => setMessage(e.target.value)} />
      </Field>
    </Dialog>
  );
}
