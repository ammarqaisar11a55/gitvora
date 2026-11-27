import { useEffect, useState } from "react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { Checkbox } from "@/components/common/Checkbox";
import { useApp } from "@/store/app";
import { repositories, git } from "@/services/git";
import { pickFolder, system } from "@/services/filesystem";
import { toAppError } from "@/services/ipc";
import { joinPath } from "@/utils/path";
import { isValidBranchName } from "@/utils/refs";

const GITIGNORES = ["Node", "Python", "Rust", "Go", "Java", "C++", "Dotnet", "Flutter"];
const LICENSES = ["MIT", "BSD-3-Clause", "ISC", "Unlicense"];

export function CreateRepositoryDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [parent, setParent] = useState("");
  const [readme, setReadme] = useState(true);
  const [gitignore, setGitignore] = useState("");
  const [license, setLicense] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void system.defaultCloneDir().then((d) => setParent((p) => p || d));
    void git.globalConfig().then((c) => c.defaultBranch && setDefaultBranch(c.defaultBranch)).catch(() => {});
  }, []);

  const nameOk = /^[^/\0]+$/.test(name.trim()) && !name.trim().startsWith("-") && name.trim() !== "." && name.trim() !== "..";
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const entry = await repositories.create({
        parent,
        name: name.trim(),
        description,
        defaultBranch,
        readme,
        gitignore: gitignore || null,
        license: license || null,
      });
      useApp.getState().addRepository(entry);
      onClose();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Create a new repository"
      onClose={onClose}
      onSubmit={() => nameOk && void create()}
      busy={busy}
      width={480}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !nameOk || !parent || !isValidBranchName(defaultBranch)}>
            Create repository
          </button>
        </>
      }
    >
      <DialogError error={error} />
      <Field label="Name">
        <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="repository name" />
      </Field>
      <Field label="Description">
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="Local path" hint={name ? `The repository will be created at ${joinPath(parent, name.trim())}` : undefined}>
        <div className="flex gap-2">
          <input className="input flex-1" value={parent} onChange={(e) => setParent(e.target.value)} />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const p = await pickFolder("Choose a parent folder", parent);
              if (p) setParent(p);
            }}
          >
            Choose…
          </button>
        </div>
      </Field>
      <div className="mb-3">
        <Checkbox checked={readme} onChange={setReadme} label="Initialize this repository with a README" />
      </div>
      <div className="flex gap-3">
        <Field label="Git ignore" className="flex-1">
          <select className="select w-full" value={gitignore} onChange={(e) => setGitignore(e.target.value)}>
            <option value="">None</option>
            {GITIGNORES.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </Field>
        <Field label="License" className="flex-1">
          <select className="select w-full" value={license} onChange={(e) => setLicense(e.target.value)}>
            <option value="">None</option>
            {LICENSES.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Default branch">
        <input className="input" value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} />
      </Field>
    </Dialog>
  );
}
