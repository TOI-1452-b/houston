"use client";
import { useState } from "react";
import { useSectionSave } from "@/components/settings/save-context";
import { Segmented, Toggle } from "@/components/ui/controls";
import { Chip, PillButton } from "@/components/ui/primitives";
import { LoaderCircle } from "lucide-react";
import type { ActionResult, SmtpInput } from "@/server/auth/keys";
import type { SmtpProvider, SmtpPublic } from "@/server/auth/mail";
import { Notice } from "./AuthFrame";
import { AuthField, PasswordInput, TextInput } from "./fields";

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
    let r: ActionResult;
    try {
      r = await onTest({ provider, host, port: Number(port), secure, user, password, from });
    } catch {
      r = { ok: false, error: "Can't reach Command Center. Check your connection and try again." };
    }
    setBusy(false);
    setResult(r);
    if (!r.ok) return r.error;
    setPassword("");
    setBase({ provider, host, port, secure, user, from });
    onSaved?.();
  }

  useSectionSave(saveId ?? "", !!saveId && dirty, test);

  const secretLabel =
    provider === "resend" ? "Resend API key" : provider === "gmail" ? "Google app password" : "Password (optional)";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="lbl">Provider</span>
        <Segmented
          label="Provider"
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
          <AuthField label="SMTP host" className="flex-[1_1_240px]">
            <TextInput
              name="smtp-host"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="smtp.example.com"
            />
          </AuthField>
          <AuthField label="Port" className="flex-[0_1_110px]">
            <TextInput
              name="smtp-port"
              className="num font-mono"
              inputMode="numeric"
              autoComplete="off"
              value={port}
              onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))}
            />
          </AuthField>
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
          <AuthField
            label={provider === "gmail" ? "Gmail address" : "User (optional)"}
            className="flex-[1_1_240px]"
            hint={provider === "custom" ? "Leave user and password empty for a relay without login." : undefined}
          >
            <TextInput
              name="smtp-user"
              type={provider === "gmail" ? "email" : "text"}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={user}
              onChange={(e) => setUser(e.target.value)}
            />
          </AuthField>
        )}
        <AuthField
          label={secretLabel}
          className="flex-[1_1_240px]"
          hint={
            provider === "gmail"
              ? "Google account › Security › App passwords (needs 2-step verification)."
              : provider === "resend"
                ? "Resend › API keys. Sending access is enough."
                : undefined
          }
        >
          <PasswordInput
            name="smtp-secret"
            autoComplete="new-password"
            value={password}
            placeholder={mask ?? (provider === "resend" ? "re_…" : "")}
            onChange={(e) => setPassword(e.target.value)}
          />
        </AuthField>
        <AuthField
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
          <TextInput
            name="smtp-from"
            type="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder={provider === "gmail" ? user || "you@gmail.com" : "dashboard@your-domain.com"}
          />
        </AuthField>
      </div>

      {busy && (
        <p className="text-muted m-0 flex items-center gap-2 text-[13px]" role="status">
          <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
          Sending a test email{testTo ? ` to ${testTo}` : ""}… This can take up to 15 seconds.
        </p>
      )}
      {result && !result.ok && (
        <Notice tone="error" title="The test email wasn't sent">
          {result.error}
        </Notice>
      )}
      {result?.ok && (
        <Notice tone="ok" title="Test email sent">
          {testTo ? `It's on its way to ${testTo}. ` : ""}Settings saved.
        </Notice>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Chip tone={connected || result?.ok ? "ok" : "muted"} dot>
          {connected || result?.ok ? "Working" : "Not tested yet"}
        </Chip>
        <PillButton type="button" onClick={() => void test()} disabled={busy} aria-busy={busy || undefined}>
          {busy ? "Sending…" : submitLabel}
        </PillButton>
      </div>
    </div>
  );
}
