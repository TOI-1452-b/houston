"use client";
import { useState } from "react";
import { useSectionSave } from "@/components/settings/save-context";
import { Segmented, Toggle } from "@/components/ui/controls";
import { Chip, Field, PillButton, fieldClass } from "@/components/ui/primitives";
import type { ActionResult, SmtpInput } from "@/server/auth/keys";
import type { SmtpProvider, SmtpPublic } from "@/server/auth/mail";
import { Notice } from "./AuthFrame";

const PROVIDERS: { value: SmtpProvider; label: string }[] = [
  { value: "resend", label: "Resend" },
  { value: "gmail", label: "Gmail" },
  { value: "custom", label: "Custom SMTP" },
];

/**
 * Email delivery form with Resend / Gmail / Custom SMTP presets. The secret field is write-only:
 * it shows the masked stored value as placeholder; typing replaces it. "Send test email" saves on success.
 * With `saveId` (Settings) unsaved edits also register with the page Save control, which tests and saves.
 */
export function SmtpForm({
  initial,
  testTo,
  onTest,
  onSaved,
  submitLabel = "Send test email",
  saveId,
}: {
  initial: SmtpPublic | null;
  testTo: string;
  onTest: (input: SmtpInput) => Promise<ActionResult>;
  onSaved?: () => void;
  submitLabel?: string;
  saveId?: string;
}) {
  const [provider, setProvider] = useState<SmtpProvider>(initial?.provider ?? "resend");
  const [host, setHost] = useState(initial?.provider === "custom" ? initial.host : "");
  const [port, setPort] = useState(String(initial?.provider === "custom" ? initial.port : 587));
  const [secure, setSecure] = useState(initial?.provider === "custom" ? initial.secure : false);
  const [user, setUser] = useState(initial?.provider !== "resend" ? (initial?.user ?? "") : "");
  const [password, setPassword] = useState("");
  const [from, setFrom] = useState(initial?.from ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);

  const sameProvider = initial?.provider === provider;
  const mask = sameProvider ? initial?.passwordMask : null;
  const connected = sameProvider && !!initial?.verifiedAt && !password && result?.ok !== false;

  const [base, setBase] = useState(() => ({ provider, host, port, secure, user, from }));
  const dirty =
    !!password ||
    provider !== base.provider ||
    from !== base.from ||
    (provider !== "resend" && user !== base.user) ||
    (provider === "custom" && (host !== base.host || port !== base.port || secure !== base.secure));

  async function test(): Promise<string | void> {
    setBusy(true);
    setResult(null);
    const r = await onTest({ provider, host, port: Number(port), secure, user, password, from });
    setBusy(false);
    setResult(r);
    if (!r.ok) return r.error;
    setPassword("");
    setBase({ provider, host, port, secure, user, from });
    onSaved?.();
  }

  useSectionSave(saveId ?? "", !!saveId && dirty, test);

  const secretLabel =
    provider === "resend" ? "Resend API key" : provider === "gmail" ? "Google app password" : "Password";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="lbl">Email delivery</span>
        <Segmented
          label="Email delivery"
          options={PROVIDERS}
          value={provider}
          onChange={(v) => {
            setProvider(v);
            setResult(null);
          }}
          className="self-start"
        />
      </div>

      {provider === "custom" && (
        <div className="flex flex-wrap gap-3.5">
          <Field label="SMTP host" className="flex-[1_1_240px]">
            <input
              className={fieldClass}
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="smtp.example.com"
            />
          </Field>
          <Field label="Port" className="flex-[0_1_110px]">
            <input className={fieldClass} inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} />
          </Field>
          <Toggle
            className="flex-[1_1_200px] self-end pb-2.5"
            label="TLS from the start"
            description="Usually port 465"
            checked={secure}
            onChange={setSecure}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-3.5">
        {provider !== "resend" && (
          <Field label={provider === "gmail" ? "Gmail address" : "User"} className="flex-[1_1_240px]">
            <input
              className={fieldClass}
              type={provider === "gmail" ? "email" : "text"}
              autoComplete="off"
              value={user}
              onChange={(e) => setUser(e.target.value)}
            />
          </Field>
        )}
        <Field
          label={secretLabel}
          className="flex-[1_1_240px]"
          hint={
            provider === "gmail" ? "Google account › Security › App passwords (needs 2-step verification)." : undefined
          }
        >
          <input
            className={fieldClass}
            type="password"
            autoComplete="new-password"
            value={password}
            placeholder={mask ?? (provider === "resend" ? "re_…" : "")}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field
          label="Sender address"
          className="flex-[1_1_240px]"
          hint={
            provider === "resend"
              ? "Must be on a domain you verified in Resend."
              : provider === "gmail"
                ? "Leave empty to use the Gmail address."
                : undefined
          }
        >
          <input
            className={fieldClass}
            type="email"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder={provider === "gmail" ? user || "you@gmail.com" : "dashboard@your-domain.com"}
          />
        </Field>
      </div>

      {result && !result.ok && <Notice tone="accent">{result.error}</Notice>}
      {result?.ok && <Notice tone="ok">Test email sent{testTo ? ` to ${testTo}` : ""}. Settings saved.</Notice>}

      <div className="flex flex-wrap items-center gap-3">
        <Chip tone={connected || result?.ok ? "ok" : "muted"} dot>
          {connected || result?.ok ? "Connected" : "Not tested"}
        </Chip>
        <PillButton type="button" onClick={() => void test()} disabled={busy}>
          {busy ? "Sending…" : submitLabel}
        </PillButton>
      </div>
    </div>
  );
}
