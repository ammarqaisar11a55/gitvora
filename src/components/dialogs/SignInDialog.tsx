import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { Dialog, DialogError, Field } from "@/components/common/Dialog";
import { Spinner } from "@/components/common/Spinner";
import { useApp } from "@/store/app";
import { useRepo } from "@/store/repo";
import { toast, useUi } from "@/store/ui";
import { github } from "@/services/github";
import { system } from "@/services/filesystem";
import { repositories } from "@/services/git";
import { newOpId, toAppError } from "@/services/ipc";
import type { DeviceFlowStart } from "@/types";

/**
 * Sign in to GitHub.com or GitHub Enterprise using the OAuth device flow in
 * the system browser, or with a personal access token.
 */
export function SignInDialog({ onClose, enterprise: initialEnterprise }: { onClose: () => void; enterprise?: boolean }) {
  const deviceFlowAvailable = useApp((s) => s.deviceFlowAvailable);
  const [enterprise] = useState(!!initialEnterprise);
  const [address, setAddress] = useState("");
  const [method, setMethod] = useState<"browser" | "token">(deviceFlowAvailable ? "browser" : "token");
  const [token, setToken] = useState("");
  const [device, setDevice] = useState<DeviceFlowStart | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (opRef.current) void repositories.cancel(opRef.current);
    },
    [],
  );

  const finish = async () => {
    await useApp.getState().reload();
    toast({ kind: "success", title: "Signed in" });
    void useRepo.getState().refreshInfo().then(() => useRepo.getState().refreshPullRequests());
    onClose();
  };

  const startBrowser = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await github.deviceStart(enterprise ? address : undefined);
      setDevice(d);
      await navigator.clipboard.writeText(d.userCode).catch(() => {});
      await system.openUrl(d.verificationUri);
      const opId = newOpId("signin");
      opRef.current = opId;
      await github.deviceComplete({ deviceCode: d.deviceCode, interval: d.interval, expiresIn: d.expiresIn, enterprise: enterprise ? address : undefined, opId });
      opRef.current = null;
      await finish();
    } catch (e) {
      const err = toAppError(e);
      if (err.kind !== "cancelled") setError(err.message);
      setDevice(null);
    } finally {
      setBusy(false);
    }
  };

  const signInToken = async () => {
    setBusy(true);
    setError(null);
    try {
      await github.signInWithToken(token, enterprise ? address : undefined);
      await finish();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const tokenUrl = enterprise && address ? `https://${address.replace(/^https?:\/\//, "").replace(/\/$/, "")}/settings/tokens` : "https://github.com/settings/tokens";
  const canSubmit = (!enterprise || address.trim().length > 0) && (method === "browser" || token.trim().length > 0);

  return (
    <Dialog
      title={enterprise ? "Sign in to GitHub Enterprise" : "Sign in to GitHub.com"}
      onClose={onClose}
      width={460}
      onSubmit={() => canSubmit && !busy && void (method === "browser" ? startBrowser() : signInToken())}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {!device && (
            <button type="submit" className="btn btn-primary" disabled={busy || !canSubmit}>
              {busy && <Spinner size={12} />} {method === "browser" ? "Continue with browser" : "Sign in"}
            </button>
          )}
        </>
      }
    >
      <DialogError error={error} />
      {enterprise && (
        <Field label="Enterprise address" hint="For example github.example.com">
          <input className="input" value={address} autoFocus disabled={busy} onChange={(e) => setAddress(e.target.value)} placeholder="github.example.com" />
        </Field>
      )}
      {device ? (
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <div>Enter this code in the browser window that just opened:</div>
          <div className="selectable rounded-[6px] border border-line bg-bg-alt px-4 py-2 font-mono text-[22px] tracking-[0.2em]">{device.userCode}</div>
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(device.userCode)}>
              <Copy size={13} /> Copy code
            </button>
            <button type="button" className="btn" onClick={() => void system.openUrl(device.verificationUri)}>
              <ExternalLink size={13} /> Open {new URL(device.verificationUri).host}
            </button>
          </div>
          <div className="flex items-center gap-2 text-fg-muted">
            <Spinner size={12} /> Waiting for authorization…
          </div>
        </div>
      ) : (
        <>
          <div className="mb-3 flex overflow-hidden rounded-[6px] border border-line-strong" role="radiogroup">
            {(["browser", "token"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                className={method === m ? "flex-1 bg-active py-1 text-active-fg" : "flex-1 py-1 hover:bg-hover"}
                onClick={() => setMethod(m)}
              >
                {m === "browser" ? "Browser" : "Personal access token"}
              </button>
            ))}
          </div>
          {method === "browser" ? (
            deviceFlowAvailable ? (
              <p className="text-fg-muted">
                Gitvora will open your web browser where you can authorize it. Your credentials are never entered into Gitvora, and the access token is
                stored in your system keyring.
              </p>
            ) : (
              <div className="banner banner-warning">
                Browser sign-in needs a GitHub OAuth App client id. Add one in{" "}
                <button type="button" className="btn-link" onClick={() => (onClose(), useUi.getState().openSettings("accounts"))}>
                  Settings › Accounts
                </button>{" "}
                or use a personal access token.
              </div>
            )
          ) : (
            <Field
              label="Personal access token"
              hint={
                <>
                  Create a token with the <code>repo</code>, <code>read:org</code> and <code>workflow</code> scopes at{" "}
                  <button type="button" className="btn-link" onClick={() => void system.openUrl(tokenUrl)}>
                    {tokenUrl.replace("https://", "")}
                  </button>
                  . It is stored in your system keyring, never on disk.
                </>
              }
            >
              <input className="input" type="password" value={token} autoFocus={!enterprise} disabled={busy} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
            </Field>
          )}
        </>
      )}
    </Dialog>
  );
}
