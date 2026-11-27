import { useState } from "react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { Checkbox } from "@/components/common/Checkbox";
import { Spinner } from "@/components/common/Spinner";
import { useApp } from "@/store/app";
import { repositories } from "@/services/git";
import { pickFolder } from "@/services/filesystem";
import { toAppError } from "@/services/ipc";
import { addRepositoryAtPath } from "@/store/actions";
import { tildify } from "@/utils/path";
import { toast } from "@/store/ui";

export function AddRepositoryDialog({ onClose }: { onClose: () => void }) {
  const known = useApp((s) => s.repositories);
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      if (found && found.length > 0) {
        let added = 0;
        for (const p of picked) {
          try {
            useApp.getState().addRepository(await repositories.add(p));
            added++;
          } catch (e) {
            setError(`${p}: ${toAppError(e).message}`);
          }
        }
        toast({ kind: "success", title: `Added ${added} repositor${added === 1 ? "y" : "ies"}` });
        onClose();
      } else if (await addRepositoryAtPath(path.trim())) {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const scan = async () => {
    if (!path.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const list = await repositories.scan(path.trim(), 3);
      const fresh = list.filter((p) => !known.some((k) => k.path === p));
      setFound(fresh);
      setPicked(new Set(fresh));
      if (list.length === 0) setError("No Git repositories were found in that folder.");
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Add local repository"
      onClose={onClose}
      onSubmit={() => void add()}
      busy={busy}
      width={520}
      footer={
        <>
          <button type="button" className="btn mr-auto" disabled={busy || !path.trim()} onClick={() => void scan()} data-tooltip="Find all repositories inside this folder">
            Scan for repositories
          </button>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || (found ? picked.size === 0 : !path.trim())}>
            {busy && <Spinner size={12} />}
            {found ? `Add ${picked.size} repositor${picked.size === 1 ? "y" : "ies"}` : "Add repository"}
          </button>
        </>
      }
    >
      <DialogError error={error} />
      <Field label="Local path">
        <div className="flex gap-2">
          <input
            className="input flex-1"
            value={path}
            autoFocus
            placeholder="/path/to/repository"
            onChange={(e) => {
              setPath(e.target.value);
              setFound(null);
            }}
          />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const p = await pickFolder("Add local repository", path);
              if (p) {
                setPath(p);
                setFound(null);
              }
            }}
          >
            Choose…
          </button>
        </div>
      </Field>
      {found && found.length > 0 && (
        <div className="max-h-[260px] overflow-auto rounded-[6px] border border-line">
          {found.map((p) => (
            <div key={p} className="flex items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0">
              <Checkbox
                checked={picked.has(p)}
                onChange={(c) =>
                  setPicked((s) => {
                    const n = new Set(s);
                    if (c) n.add(p);
                    else n.delete(p);
                    return n;
                  })
                }
                label={<span className="truncate">{tildify(p)}</span>}
              />
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
