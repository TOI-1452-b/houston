"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, Copy } from "lucide-react";
import { Notice } from "@/components/auth/AuthFrame";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { SmtpForm } from "@/components/auth/SmtpForm";
import { Card, Chip, Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/cn";
import { claudeDesktopConfig } from "@/lib/mcp-config";
import { createOwner, finishSetup, pollVerified, resendVerification, saveAi, saveBasics, saveEmailDelivery } from "./actions";
import type { SetupStatus } from "./status";

const STEPS = ["Your account", "Email delivery", "Verify email", "Basics", "AI", "Done"];

export function Wizard({ status }: { status: SetupStatus }) {
  const router = useRouter();
  // The page passes key={status.step}, so this resets whenever the server moves to another step.
  const [view, setView] = useState(status.step);
  const refresh = () => router.refresh();

  // Steps 1–3 can be revisited while the email isn't verified; after that only 4–5.
  const canOpen = (n: number) =>
    n <= status.step && (status.owner?.verified ? n >= 4 && n <= 5 : n <= 3);
  const needsOwnerLogin = view >= 4 && status.viewer !== "owner";

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-wrap gap-1.5" aria-label="Setup steps">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const done = n < status.step;
          return (
            <li key={label}>
              <button
                type="button"
                disabled={!canOpen(n)}
                onClick={() => setView(n as SetupStatus["step"])}
                aria-current={view === n ? "step" : undefined}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-3 py-1.5 font-mono text-[11px] tracking-[0.08em] uppercase transition-colors",
                  view === n ? "bg-text text-ground" : done ? "bg-chip text-text-soft" : "text-faint",
                  canOpen(n) && view !== n && "hover:text-text cursor-pointer",
                )}
              >
                {done ? <Check size={12} aria-hidden /> : <span>{n}</span>}
                {label}
              </button>
            </li>
          );
        })}
      </ol>

      <Card className="gap-5">
        {needsOwnerLogin ? (
          <OwnerSignIn email={status.owner?.email ?? ""} />
        ) : view === 1 ? (
          <AccountStep status={status} onDone={refresh} />
        ) : view === 2 ? (
          <EmailStep status={status} onDone={refresh} />
        ) : view === 3 ? (
          <VerifyStep status={status} onBack={() => setView(2)} />
        ) : view === 4 ? (
          <BasicsStep status={status} onDone={refresh} />
        ) : view === 5 ? (
          <AiStep status={status} onDone={refresh} />
        ) : (
          <DoneStep />
        )}
      </Card>
      {status.windowEnd && status.viewer === "bootstrap" && (
        <p className="text-muted text-[13px]">
          The setup login closes at{" "}
          <LocalTime iso={status.windowEnd} />. Restarting the
          container opens a new 30-minute window.
        </p>
      )}
    </div>
  );
}

const noSubscribe = () => () => {};
const hhmm = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });

/** The server runs in UTC (container), the viewer usually not: show the browser's time once hydrated. */
function LocalTime({ iso }: { iso: string }) {
  const text = useSyncExternalStore(
    noSubscribe,
    () => hhmm(iso),
    () => `${hhmm(iso, "UTC")} UTC`,
  );
  return <time dateTime={iso}>{text}</time>;
}

function StepTitle({ n, title, text }: { n: number; title: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="lbl">Step {n} of 6</span>
      <h2 className="text-[20px] font-normal">{title}</h2>
      <p className="text-muted text-[13px]">{text}</p>
    </div>
  );
}

function Err({ msg }: { msg: string }) {
  return msg ? <Notice tone="accent">{msg}</Notice> : null;
}

function AccountStep({ status, onDone }: { status: SetupStatus; onDone: () => void }) {
  const [name, setName] = useState(status.owner?.name ?? "");
  const [email, setEmail] = useState(status.owner?.email ?? "");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 12) return setError("Use at least 12 characters.");
    setBusy(true);
    setError("");
    const r = await createOwner({ name, email, password: pw });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDone();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <StepTitle n={1} title="Your account" text="This is the only account. The default admin login is deleted at the end." />
      <div className="flex flex-wrap gap-3.5">
        <Field label="Name" className="flex-[1_1_200px]">
          <input className={fieldClass} autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" className="flex-[1_1_240px]">
          <input
            className={fieldClass}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
      </div>
      <Field label="Password" hint="12 to 128 characters.">
        <input
          className={fieldClass}
          type="password"
          autoComplete="new-password"
          required
          maxLength={128}
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
      </Field>
      <PasswordStrength value={pw} />
      {status.owner && !status.owner.verified && (
        <Notice>Saving replaces the unverified account {status.owner.email}.</Notice>
      )}
      <Err msg={error} />
      <div className="flex justify-end">
        <PillButton type="submit" variant="primary" disabled={busy}>
          {busy ? "Creating…" : "Next"}
        </PillButton>
      </div>
    </form>
  );
}

function EmailStep({ status, onDone }: { status: SetupStatus; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <StepTitle
        n={2}
        title="Email delivery"
        text={`Needed for email verification and password reset. The test email goes to ${status.owner?.email}.`}
      />
      <SmtpForm initial={status.smtp} testTo={status.owner?.email ?? ""} onTest={saveEmailDelivery} onSaved={onDone} />
      <div className="flex justify-end">
        <PillButton variant="primary" disabled={!status.smtp?.verifiedAt} onClick={onDone}>
          Next
        </PillButton>
      </div>
    </div>
  );
}

function VerifyStep({ status, onBack }: { status: SetupStatus; onBack: () => void }) {
  const email = status.owner?.email ?? "";
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "accent"; text: string } | null>(null);
  const [sentAt, setSentAt] = useState(status.verificationSentAt ? new Date(status.verificationSentAt).getTime() : 0);
  const [now, setNow] = useState(() => Date.now());
  const wait = Math.max(0, Math.ceil((sentAt + 60_000 - now) / 1000));

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    // The link may be opened on another device: poll and reload once verified.
    const p = setInterval(async () => {
      if (await pollVerified()) window.location.reload();
    }, 4000);
    return () => {
      clearInterval(t);
      clearInterval(p);
    };
  }, []);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const r = await authClient.emailOtp.verifyEmail({ email, otp: code.replace(/\s/g, "") });
    setBusy(false);
    if (r.error) return setMsg({ tone: "accent", text: r.error.message || "Wrong or expired code." });
    window.location.reload();
  }

  async function resend() {
    const r = await resendVerification();
    if (!r.ok) return setMsg({ tone: "accent", text: r.error });
    setSentAt(Date.now());
    setMsg({ tone: "ok", text: "Sent again." });
  }

  return (
    <form onSubmit={verify} className="flex flex-col gap-4">
      <StepTitle
        n={3}
        title="Verify your email"
        text={`We sent a link and a 6-digit code to ${email}. Open the link, or enter the code here. This page continues by itself.`}
      />
      <Field label="Code" className="max-w-[240px]">
        <input
          className={cn(fieldClass, "tracking-[0.3em]")}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </Field>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <PillButton type="button" variant="ghost" onClick={onBack}>
            Back
          </PillButton>
          <PillButton type="button" onClick={resend} disabled={wait > 0}>
            {wait > 0 ? `Resend in ${wait}s` : "Resend email"}
          </PillButton>
        </div>
        <PillButton type="submit" variant="primary" disabled={busy || code.trim().length < 6}>
          {busy ? "Checking…" : "Verify"}
        </PillButton>
      </div>
    </form>
  );
}

function OwnerSignIn({ email }: { email: string }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await authClient.signIn.email({ email, password: pw });
    setBusy(false);
    if (r.error) return setError(r.error.message || "Sign-in failed.");
    window.location.reload();
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <StepTitle n={3} title="Email verified" text={`Sign in as ${email} to continue setup.`} />
      <Field label="Password">
        <input
          className={fieldClass}
          type="password"
          autoComplete="current-password"
          autoFocus
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
      </Field>
      <Err msg={error} />
      <div className="flex justify-end">
        <PillButton type="submit" variant="primary" disabled={busy}>
          Continue
        </PillButton>
      </div>
    </form>
  );
}

const DATE_FORMATS = [
  { value: "DD.MM.YYYY", label: "08.12.2026" },
  { value: "YYYY-MM-DD", label: "2026-12-08" },
  { value: "MM/DD/YYYY", label: "12/08/2026" },
];

const noopSubscribe = () => () => {};


function BasicsStep({ status, onDone }: { status: SetupStatus; onDone: () => void }) {
  const zones = status.zones;
  const detected = useSyncExternalStore(
    noopSubscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin",
    () => "Europe/Berlin",
  );
  const [picked, setTz] = useState<string | null>(status.basics.timezone);
  const tz = picked ?? detected;
  const [lang, setLang] = useState(status.basics.language);
  const [fmt, setFmt] = useState(status.basics.dateFormat);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await saveBasics({ timezone: tz, language: lang, dateFormat: fmt });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDone();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <StepTitle n={4} title="Basics" text="You can change these later in Settings › Profile." />
      <div className="flex flex-wrap gap-3.5">
        <Field label="Time zone" className="flex-[1_1_240px]">
          <select className={fieldClass} value={tz} onChange={(e) => setTz(e.target.value)}>
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </Field>
        <Field label="Language" className="flex-[1_1_140px]">
          <select className={fieldClass} value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="en">English</option>
            <option value="de">Deutsch</option>
          </select>
        </Field>
        <Field label="Date format" className="flex-[1_1_140px]">
          <select className={fieldClass} value={fmt} onChange={(e) => setFmt(e.target.value)}>
            {DATE_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Err msg={error} />
      <div className="flex justify-end">
        <PillButton type="submit" variant="primary" disabled={busy}>
          Next
        </PillButton>
      </div>
    </form>
  );
}

function AiStep({ status, onDone }: { status: SetupStatus; onDone: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(skip: boolean) {
    setBusy(true);
    setError("");
    const r = await saveAi({ key, skip });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDone();
  }

  return (
    <div className="flex flex-col gap-4">
      <StepTitle
        n={5}
        title="AI (optional)"
        text="An Anthropic API key turns on urgency scoring and summaries. Without it these stay off and the app says so."
      />
      <Field label="Anthropic API key">
        <input
          className={fieldClass}
          type="password"
          autoComplete="off"
          placeholder={status.ai.mask ?? "sk-ant-…"}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </Field>
      {status.ai.verified && !key && (
        <Chip tone="ok" dot className="self-start">
          Connected
        </Chip>
      )}
      <Err msg={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <PillButton type="button" variant="ghost" onClick={() => run(true)} disabled={busy}>
          Skip
        </PillButton>
        <PillButton type="button" variant="primary" onClick={() => run(false)} disabled={busy || (!key && !status.ai.mask)}>
          {busy ? "Testing…" : "Test and continue"}
        </PillButton>
      </div>
    </div>
  );
}

function DoneStep() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ token: string; endpoint: string } | null>(null);

  async function finish() {
    setBusy(true);
    const r = await finishSetup();
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setResult(r.data!);
  }

  if (!result)
    return (
      <div className="flex flex-col gap-4">
        <StepTitle
          n={6}
          title="Finish setup"
          text="This deletes the default admin login and its sessions, closes sign-up for good and creates your MCP token for Claude Desktop."
        />
        <Err msg={error} />
        <div className="flex justify-end">
          <PillButton variant="primary" onClick={finish} disabled={busy}>
            {busy ? "Finishing…" : "Finish setup"}
          </PillButton>
        </div>
      </div>
    );

  const config = claudeDesktopConfig(result.endpoint, result.token);
  return (
    <div className="flex flex-col gap-4">
      <StepTitle n={6} title="All set" text="Copy your MCP token now. It is shown only once; you can rotate it in Settings › Claude & MCP." />
      <CopyBlock label="MCP token" value={result.token} />
      <CopyBlock label="Claude Desktop config (claude_desktop_config.json)" value={config} pre />
      <div className="flex justify-end">
        <PillButton variant="primary" onClick={() => router.push("/")}>
          Open overview
        </PillButton>
      </div>
    </div>
  );
}

function CopyBlock({ label, value, pre }: { label: string; value: string; pre?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="lbl">{label}</span>
      <div className="bg-inner border-line flex items-start gap-2 rounded-xl border p-3">
        {pre ? (
          <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-[12px] leading-relaxed">{value}</pre>
        ) : (
          <code className="min-w-0 flex-1 font-mono text-[13px] break-all">{value}</code>
        )}
        <button
          type="button"
          aria-label={`Copy ${label}`}
          className="text-muted hover:text-text shrink-0 cursor-pointer p-1"
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
    </div>
  );
}
