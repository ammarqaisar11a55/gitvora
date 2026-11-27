import { useMemo, useState } from "react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { Checkbox } from "@/components/common/Checkbox";
import { useRepo } from "@/store/repo";
import * as actions from "@/store/actions";
import { isValidBranchName, sanitizeBranchName } from "@/utils/refs";

const DEFAULTS = ["main", "master", "trunk", "develop"];

export function CreateBranchDialog({ onClose, startPoint }: { onClose: () => void; startPoint?: { sha: string; label: string } }) {
  const branches = useRepo((s) => s.branches);
  const status = useRepo((s) => s.status);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const current = status?.branch;
  const defaultBranch = branches.find((b) => !b.isRemote && DEFAULTS.includes(b.name))?.name;
  const [from, setFrom] = useState<string>(startPoint ? "start" : "current");
  const exists = branches.some((b) => !b.isRemote && b.name === name);
  const valid = isValidBranchName(name) && !exists;

  const create = async () => {
    setBusy(true);
    const sp = from === "start" ? startPoint!.sha : from === "default" ? defaultBranch! : null;
    if (await actions.createBranch(name, sp, true)) onClose();
    setBusy(false);
  };

  return (
    <Dialog
      title="Create a branch"
      onClose={onClose}
      busy={busy}
      onSubmit={() => valid && void create()}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid || busy}>
            Create branch
          </button>
        </>
      }
    >
      <Field
        label="Name"
        hint={
          exists ? (
            <span className="text-danger">A branch named {name} already exists.</span>
          ) : name && !isValidBranchName(name) ? (
            <span className="text-danger">This is not a valid branch name.</span>
          ) : undefined
        }
      >
        <input className="input" value={name} autoFocus onChange={(e) => setName(sanitizeBranchName(e.target.value))} placeholder="feature/my-change" />
      </Field>
      <div className="label">Create branch based on…</div>
      <div className="flex flex-col gap-1.5">
        {startPoint && <Radio checked={from === "start"} onChange={() => setFrom("start")} label={<>Commit <code>{startPoint.label}</code></>} />}
        <Radio checked={from === "current"} onChange={() => setFrom("current")} label={<>Current branch {current ? <code>{current}</code> : "(detached HEAD)"}</>} hint="New branch starts from your latest work, including unpushed commits." />
        {defaultBranch && defaultBranch !== current && (
          <Radio checked={from === "default"} onChange={() => setFrom("default")} label={<>Default branch <code>{defaultBranch}</code></>} hint="Good for starting something unrelated to the current branch." />
        )}
      </div>
    </Dialog>
  );
}

function Radio({ checked, onChange, label, hint }: { checked: boolean; onChange: () => void; label: React.ReactNode; hint?: string }) {
  return (
    <label className="flex cursor-default items-start gap-2">
      <input type="radio" className="mt-[3px] accent-[var(--c-accent)]" checked={checked} onChange={onChange} />
      <span>
        {label}
        {hint && <span className="hint block">{hint}</span>}
      </span>
    </label>
  );
}

export function RenameBranchDialog({ onClose, name: initial }: { onClose: () => void; name?: string }) {
  const status = useRepo((s) => s.status);
  const branches = useRepo((s) => s.branches);
  const oldName = initial ?? status?.branch ?? "";
  const branch = branches.find((b) => !b.isRemote && b.name === oldName);
  const [name, setName] = useState(oldName);
  const [busy, setBusy] = useState(false);
  const valid = isValidBranchName(name) && name !== oldName && !branches.some((b) => !b.isRemote && b.name === name);
  return (
    <Dialog
      title="Rename branch"
      onClose={onClose}
      busy={busy}
      onSubmit={async () => {
        if (!valid) return;
        setBusy(true);
        if (await actions.renameBranch(oldName, name)) onClose();
        setBusy(false);
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid || busy}>
            Rename {oldName}
          </button>
        </>
      }
    >
      {branch?.upstream && (
        <div className="banner banner-warning mb-3 text-[11px]">
          This branch is tracking <code>{branch.upstream}</code>. Renaming it locally doesn't rename the remote branch; publish it again under the new name.
        </div>
      )}
      <Field label="Name">
        <input className="input" value={name} autoFocus onChange={(e) => setName(sanitizeBranchName(e.target.value))} />
      </Field>
    </Dialog>
  );
}

export function DeleteBranchDialog({ onClose, name: initial }: { onClose: () => void; name?: string }) {
  const status = useRepo((s) => s.status);
  const branches = useRepo((s) => s.branches);
  const name = initial ?? status?.branch ?? "";
  const branch = useMemo(() => branches.find((b) => !b.isRemote && b.name === name), [branches, name]);
  const remote = branch?.upstream && !branch.upstreamGone ? branch.upstream.split("/")[0] : null;
  const [alsoRemote, setAlsoRemote] = useState(false);
  const [busy, setBusy] = useState(false);
  const isCurrent = status?.branch === name;
  return (
    <Dialog
      title="Delete branch"
      type="warning"
      onClose={onClose}
      busy={busy}
      onSubmit={async () => {
        if (isCurrent) return;
        setBusy(true);
        if (await actions.deleteBranch(name, alsoRemote ? remote : null)) onClose();
        setBusy(false);
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy || isCurrent}>
            Delete
          </button>
        </>
      }
    >
      <DialogError error={isCurrent ? "You can't delete the branch you're on. Switch to another branch first." : null} />
      <p className="mb-3">
        Delete the branch <strong>{name}</strong>? This cannot be undone.
      </p>
      {remote && <Checkbox checked={alsoRemote} onChange={setAlsoRemote} label={<>Also delete <code>{branch?.upstream}</code> from the remote</>} />}
    </Dialog>
  );
}
