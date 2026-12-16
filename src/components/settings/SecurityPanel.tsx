"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { renderSVG } from "uqr";
import { Notice } from "@/components/auth/AuthFrame";
import { SettingRow } from "./rows";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { DateText } from "@/components/ui/date";
import { Chip, Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";
import { logSecurityChange, revokeSession, signOutEverywhere } from "@/server/auth/actions";

type SessionRow = { id: string; device: string; ip: string | null; lastSeen: string; current: boolean };
type PasskeyRow = { id: string; name: string; createdAt: string | null };
type Panel = null | "password" | "2fa" | "2fa-off";
type Msg = { tone: "ok" | "accent"; text: string } | null;

function ago(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 2) return "active now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function SecurityPanel({
  twoFactorEnabled,
  passkeys,
  sessions,
}: {
  twoFactorEnabled: boolean;
  passkeys: PasskeyRow[];
  sessions: SessionRow[];
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const toggle = (p: Panel) => {
    setMsg(null);
    setPanel((x) => (x === p ? null : p));
  };
  const done = (text: string) => {
    setPanel(null);
    setMsg({ tone: "ok", text });
    router.refresh();
  };

  async function addPasskey() {
    setMsg(null);
    const r = await authClient.passkey.addPasskey({ name: navigator.platform || "Passkey" });
    if (r?.error) return setMsg({ tone: "accent", text: r.error.message || "Passkey was not added." });
    await logSecurityChange("passkey");
    done("Passkey added.");
  }

  async function removePasskey(id: string) {
    if (!confirm("Remove this passkey?")) return;
    const r = await authClient.passkey.deletePasskey({ id });
    if (r?.error) return setMsg({ tone: "accent", text: r.error.message || "Failed." });
    await logSecurityChange("passkey");
    done("Passkey removed.");
  }

  async function signOut() {
    await authClient.signOut();
    router.push("/login?signedout=1");
  }

  async function everywhere() {
    if (!confirm("Sign out on every device, including this one?")) return;
    const r = await signOutEverywhere();
    if (!r.ok) return setMsg({ tone: "accent", text: r.error });
    router.push("/login?signedout=1");
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col">
        <SettingRow id="security-password" title="Password" description="Changing it signs out your other devices.">
          <PillButton size="sm" onClick={() => toggle("password")} aria-expanded={panel === "password"}>
            Change
          </PillButton>
        </SettingRow>
        {panel === "password" && (
          <div className="pb-3.5">
            <ChangePassword onDone={() => done("Password changed. Other devices were signed out.")} />
          </div>
        )}
        <SettingRow
          id="security-two-factor"
          title="Two-factor authentication"
          description={
            twoFactorEnabled
              ? "On: sign-in asks for a code from your authenticator app."
              : "Ask for a code from an authenticator app (TOTP) at sign-in."
          }
        >
          {twoFactorEnabled && (
            <Chip tone="ok" dot>
              On
            </Chip>
          )}
          {twoFactorEnabled ? (
            <PillButton size="sm" onClick={() => toggle("2fa-off")} aria-expanded={panel === "2fa-off"}>
              Turn off
            </PillButton>
          ) : (
            <PillButton size="sm" onClick={() => toggle("2fa")} aria-expanded={panel === "2fa"}>
              Set up
            </PillButton>
          )}
        </SettingRow>
        {panel === "2fa" && (
          <div className="pb-3.5">
            <EnableTotp onDone={() => done("Two-factor is on. Keep your backup codes safe.")} />
          </div>
        )}
        {panel === "2fa-off" && (
          <div className="pb-3.5">
            <DisableTotp onDone={() => done("Two-factor is off.")} />
          </div>
        )}
        <SettingRow
          id="security-passkeys"
          title="Passkeys"
          description={
            passkeys.length
              ? `${passkeys.length} saved. Sign in with Touch ID, Face ID or a security key.`
              : "Sign in with Touch ID, Face ID or a security key."
          }
        >
          <PillButton size="sm" onClick={addPasskey}>
            Add passkey
          </PillButton>
        </SettingRow>
        {passkeys.map((k) => (
          <div
            key={k.id}
            className="border-line flex items-center justify-between gap-3 border-t py-3 pl-4 text-[14px]"
          >
            <span className="min-w-0 truncate" title={k.name}>
              {k.name}
            </span>
            <span className="flex items-center gap-3">
              {k.createdAt && (
                <span className="text-muted text-[12px]">
                  Added <DateText value={k.createdAt} />
                </span>
              )}
              <PillButton size="sm" variant="ghost" onClick={() => removePasskey(k.id)}>
                Remove
              </PillButton>
            </span>
          </div>
        ))}
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <div id="security-sessions" className="flex flex-col">
        <span className="pb-2 text-[14px] font-medium">Active sessions</span>
        {sessions.map((s) => (
          <div key={s.id} className="border-line flex flex-wrap items-center justify-between gap-3 border-t py-3">
            <span className="flex items-center gap-2">
              {s.device}
              {s.current && <Chip tone="ok">This device</Chip>}
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-3">
              {/* Relative time: server and browser can be a minute apart (QA SET-1). */}
              <span className="text-muted font-mono text-[12px] break-all" suppressHydrationWarning>
                {[s.ip, ago(s.lastSeen)].filter(Boolean).join(", ")}
              </span>
              {!s.current && (
                <PillButton
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    const r = await revokeSession(s.id);
                    if (!r.ok) setMsg({ tone: "accent", text: r.error });
                    else router.refresh();
                  }}
                >
                  Revoke
                </PillButton>
              )}
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <PillButton onClick={signOut}>Sign out</PillButton>
        <PillButton variant="danger" onClick={everywhere}>
          Sign out everywhere
        </PillButton>
      </div>
    </div>
  );
}

function SubForm({ children, onSubmit }: { children: React.ReactNode; onSubmit: (e: React.FormEvent) => void }) {
  return (
    <form onSubmit={onSubmit} className="bg-inner border-line rounded-inner flex flex-col gap-3.5 border p-5">
      {children}
    </form>
  );
}

function ChangePassword({ onDone }: { onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 12) return setError("Use at least 12 characters.");
    if (pw !== pw2) return setError("The new passwords don't match.");
    setBusy(true);
    const r = await authClient.changePassword({ currentPassword: current, newPassword: pw, revokeOtherSessions: true });
    setBusy(false);
    if (r.error) return setError(r.error.message || "Failed.");
    await logSecurityChange("password");
    onDone();
  }

  return (
    <SubForm onSubmit={submit}>
      <Field label="Current password">
        <input
          className={fieldClass}
          type="password"
          autoComplete="current-password"
          required
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-3.5">
        <Field label="New password" className="flex-[1_1_220px]">
          <input
            className={fieldClass}
            type="password"
            autoComplete="new-password"
            maxLength={128}
            required
            value={pw}
            onChange={(e) => setPw(e.target.value)}
          />
        </Field>
        <Field label="Repeat new password" className="flex-[1_1_220px]">
          <input
            className={fieldClass}
            type="password"
            autoComplete="new-password"
            maxLength={128}
            required
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
          />
        </Field>
      </div>
      <PasswordStrength value={pw} />
      {error && <Notice tone="accent">{error}</Notice>}
      <div className="flex justify-end">
        <PillButton type="submit" variant="primary" disabled={busy}>
          {busy ? "Saving…" : "Change password"}
        </PillButton>
      </div>
    </SubForm>
  );
}

function EnableTotp({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ uri: string; secret: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await authClient.twoFactor.enable({ password });
    setBusy(false);
    if (r.error || !r.data || r.data.method !== "totp") return setError(r.error?.message || "Failed.");
    const secret = new URL(r.data.totpURI).searchParams.get("secret") ?? "";
    setSetup({ uri: r.data.totpURI, secret, backupCodes: r.data.backupCodes });
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") });
    setBusy(false);
    if (r.error) return setError(r.error.message || "Wrong code.");
    await logSecurityChange("two-factor");
    onDone();
  }

  if (!setup)
    return (
      <SubForm onSubmit={start}>
        <Field label="Confirm with your password">
          <input
            className={fieldClass}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && <Notice tone="accent">{error}</Notice>}
        <div className="flex justify-end">
          <PillButton type="submit" variant="primary" disabled={busy}>
            Continue
          </PillButton>
        </div>
      </SubForm>
    );

  return (
    <SubForm onSubmit={verify}>
      <p className="text-text-soft text-[13px]">
        Scan the code with your authenticator app (1Password, Google Authenticator, …), then enter the 6-digit code.
      </p>
      <div className="flex flex-wrap items-start gap-5">
        <div
          // Scanners need dark modules on a light ground in both colour modes, so the QR code keeps
          // plain black on white instead of the theme tokens.
          className="border-border rounded-inner h-[168px] w-[168px] shrink-0 overflow-hidden border bg-white p-2 [&>svg]:h-full [&>svg]:w-full"
          role="img"
          aria-label="QR code for your authenticator app"
          dangerouslySetInnerHTML={{ __html: renderSVG(setup.uri, { blackColor: "black", whiteColor: "white" }) }}
        />
        <div className="flex min-w-[200px] flex-1 flex-col gap-3">
          <Field label="Secret (manual entry)">
            <code className="font-mono text-[12px] break-all">{setup.secret}</code>
          </Field>
          <Field label="Backup codes (save them now)">
            <code className="font-mono text-[12px] leading-relaxed">{setup.backupCodes.join("  ")}</code>
          </Field>
        </div>
      </div>
      <Field label="Code" className="max-w-[220px]">
        <input
          className={fieldClass}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </Field>
      {error && <Notice tone="accent">{error}</Notice>}
      <div className="flex justify-end">
        <PillButton type="submit" variant="primary" disabled={busy}>
          Turn on two-factor
        </PillButton>
      </div>
    </SubForm>
  );
}

function DisableTotp({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await authClient.twoFactor.disable({ password });
    if (r.error) return setError(r.error.message || "Failed.");
    await logSecurityChange("two-factor");
    onDone();
  }
  return (
    <SubForm onSubmit={submit}>
      <Field label="Confirm with your password">
        <input
          className={fieldClass}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {error && <Notice tone="accent">{error}</Notice>}
      <div className="flex justify-end">
        <PillButton type="submit" variant="danger">
          Turn off two-factor
        </PillButton>
      </div>
    </SubForm>
  );
}
