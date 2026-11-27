import { useState } from "react";
import { KeyRound, ShieldAlert } from "lucide-react";
import { Dialog, Field } from "@/components/common/Dialog";
import { Checkbox } from "@/components/common/Checkbox";
import { credentials } from "@/services/git";
import type { TrampolinePrompt } from "@/types";

/**
 * Answers a prompt relayed by the credential trampoline (username / password,
 * SSH passphrase, unknown SSH host). Closing without answering cancels it.
 */
export function CredentialPromptDialog({ prompt, onClose }: { prompt: TrampolinePrompt; onClose: () => void }) {
  const [username, setUsername] = useState(prompt.username ?? "");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [done, setDone] = useState(false);

  const respond = (response: Parameters<typeof credentials.respond>[1]) => {
    if (done) return;
    setDone(true);
    void credentials.respond(prompt.id, response);
    onClose();
  };

  if (prompt.kind === "hostKey") {
    return (
      <Dialog
        title={prompt.title}
        type="warning"
        width={520}
        onClose={() => respond({ accept: false })}
        onSubmit={() => respond({ accept: true })}
        footer={
          <>
            <button type="button" className="btn" onClick={() => respond({ accept: false })}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Trust and continue
            </button>
          </>
        }
      >
        <div className="mb-2 flex items-start gap-2">
          <ShieldAlert size={18} className="mt-0.5 flex-none text-warning" />
          <p>The authenticity of this host can't be established. Only continue if the fingerprint matches the one published by the server's owner.</p>
        </div>
        <pre className="selectable max-h-[220px] overflow-auto whitespace-pre-wrap rounded bg-bg-alt p-2 font-mono text-[11px]">{prompt.message}</pre>
      </Dialog>
    );
  }

  const needsUser = prompt.kind === "credentials";
  const canSubmit = (!needsUser || username.trim().length > 0) && password.length > 0;
  return (
    <Dialog
      title={prompt.title}
      width={440}
      onClose={() => respond(null)}
      onSubmit={() => canSubmit && respond({ username: needsUser ? username.trim() : undefined, password, remember: prompt.canRemember && remember })}
      footer={
        <>
          <button type="button" className="btn" onClick={() => respond(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            Continue
          </button>
        </>
      }
    >
      <div className="mb-3 flex items-start gap-2">
        <KeyRound size={18} className="mt-0.5 flex-none text-fg-muted" />
        <div>
          <p className="selectable whitespace-pre-wrap">{prompt.message}</p>
          {prompt.operation && <p className="hint mt-1">While: {prompt.operation}</p>}
        </div>
      </div>
      {needsUser && (
        <Field label="Username">
          <input className="input" value={username} autoFocus onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </Field>
      )}
      <Field label={prompt.kind === "passphrase" ? "Passphrase" : prompt.kind === "text" ? "Response" : "Password or access token"}>
        <input
          className="input"
          type={prompt.kind === "text" ? "text" : "password"}
          value={password}
          autoFocus={!needsUser}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
      </Field>
      {prompt.canRemember && (
        <Checkbox
          checked={remember}
          onChange={setRemember}
          label={prompt.kind === "passphrase" ? "Remember the passphrase in the system keyring" : "Save in the system keyring"}
        />
      )}
    </Dialog>
  );
}
