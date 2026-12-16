"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, LoaderCircle } from "lucide-react";
import { Notice } from "@/components/auth/AuthFrame";
import { explainAuthError, OFFLINE } from "@/components/auth/auth-errors";
import {
  AuthField,
  EMAIL_RE,
  PasswordInput,
  SubmitButton,
  TextInput,
  focusFirstInvalid,
  inputClass,
  useFieldProps,
} from "@/components/auth/fields";
import { PasswordStrength, passwordProblem } from "@/components/auth/PasswordStrength";
import { SetupWindowTime, useMinutesLeft } from "@/components/auth/SetupWindowTime";
import { SmtpForm } from "@/components/auth/SmtpForm";
import { Card, PillButton } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/cn";
import { claudeDesktopConfig } from "@/lib/mcp-config";
import {
  createOwner,
  finishSetup,
  pollVerified,
  resendVerification,
  saveAi,
  saveBasics,
  saveEmailDelivery,
} from "./actions";
import type { SetupStatus } from "./status";

type StepNo = SetupStatus["step"];
const STEPS = ["Your account", "Email delivery", "Verify email", "Basics", "AI", "Finish"];

/**
 * Set right before moving to another step so the new step's heading takes focus (screen readers hear
 * it). Kept in sessionStorage too, because some steps continue with a full page reload.
 */
let focusNextHeading = false;
function markFocusNext() {
  focusNextHeading = true;
  try {
    sessionStorage.setItem("setup.focusHeading", "1");
  } catch {}
}
function takeFocusNext(): boolean {
  let stored = false;
  try {
    stored = sessionStorage.getItem("setup.focusHeading") === "1";
    sessionStorage.removeItem("setup.focusHeading");
  } catch {}
  const v = focusNextHeading || stored;
  focusNextHeading = false;
  return v;
}

/** Runs a server action; a network failure becomes a readable error instead of an unhandled throw. */
async function call<T extends { ok: boolean }>(fn: () => Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await fn();
  } catch {
    return { ok: false, error: OFFLINE };
  }
}

export function Wizard({ status }: { status: SetupStatus }) {
  const router = useRouter();
  // The page passes key={step-viewer}, so this resets whenever the server moves to another step.
  const [view, setView] = useState<StepNo>(status.step);
  const go = (n: StepNo) => {
    markFocusNext();
    setView(n);
  };
  // After a step is saved: reload the server status. When the server's step moves on, the page
  // remounts the wizard; when it doesn't (a revisited earlier step), move forward here.
  const refresh = () => {
    markFocusNext();
    setView((v) => Math.min(6, Math.max(v + 1, status.step)) as StepNo);
    router.refresh();
  };

  // Steps 1–3 can be revisited while the email isn't verified; after that only 4–5.
  const canOpen = (n: number) => n <= status.step && (status.owner?.verified ? n >= 4 && n <= 5 : n <= 3);
  const needsOwnerLogin = view >= 4 && status.viewer !== "owner";

  return (
    <div className="flex flex-col gap-6">
      <StepBar current={view} reached={status.step} canOpen={canOpen} onOpen={go} />
      <Card className="gap-5">
        {needsOwnerLogin ? (
          <OwnerSignIn email={status.owner?.email ?? ""} />
        ) : view === 1 ? (
          <AccountStep status={status} onDone={refresh} />
        ) : view === 2 ? (
          <EmailStep status={status} onDone={refresh} />
        ) : view === 3 ? (
          <VerifyStep status={status} onChangeEmail={() => go(1)} />
        ) : view === 4 ? (
          <BasicsStep status={status} onDone={refresh} />
        ) : view === 5 ? (
          <AiStep status={status} onDone={refresh} />
        ) : (
          <DoneStep status={status} />
        )}
      </Card>
    </div>
  );
}

/* ---------- Step bar ---------- */

/**
 * One row at every width (VITA-152): six segments. Labels show from `sm`; on phones a single line
 * names the current step. Only steps you can go back to are buttons.
 */
function StepBar({
  current,
  reached,
  canOpen,
  onOpen,
}: {
  current: StepNo;
  reached: StepNo;
  canOpen: (n: number) => boolean;
  onOpen: (n: StepNo) => void;
}) {
  return (
    <nav aria-label="Setup progress" className="flex flex-col gap-2">
      <ol className="m-0 grid list-none grid-cols-6 gap-1.5 p-0">
        {STEPS.map((label, i) => {
          const n = (i + 1) as StepNo;
          const state = n === current ? "current" : n < reached ? "done" : "upcoming";
          const clickable = n !== current && canOpen(n);
          const inner = (
            <>
              <span
                aria-hidden
                className={cn(
                  "block h-1 w-full transition-colors duration-150",
                  state === "current" ? "bg-accent" : state === "done" ? "bg-ok" : "bg-line",
                )}
              />
              <span
                aria-hidden
                className={cn(
                  "hidden min-w-0 items-center gap-1 text-[12px] leading-tight sm:flex",
                  state === "current" ? "text-text font-medium" : state === "done" ? "text-muted" : "text-faint",
                )}
              >
                {state === "done" && <Check size={12} aria-hidden className="text-ok shrink-0" />}
                <span className="truncate" title={label}>
                  {label}
                </span>
              </span>
              <span className="sr-only">
                {`Step ${n}, ${label}, ${state === "done" ? "done" : state === "current" ? "current step" : "not started"}`}
              </span>
            </>
          );
          return (
            <li key={label} className="min-w-0" aria-current={state === "current" ? "step" : undefined}>
              {clickable ? (
                <button
                  type="button"
                  aria-label={`Go to step ${n}, ${label}${state === "done" ? ", done" : ""}`}
                  onClick={() => onOpen(n)}
                  className="group rounded-chip -my-2 flex w-full cursor-pointer flex-col gap-2 py-2 text-left sm:my-0 sm:py-0 [&>span:nth-child(2)]:hover:text-text [&>span:nth-child(2)]:hover:underline [&>span:nth-child(2)]:underline-offset-4"
                >
                  {inner}
                </button>
              ) : (
                <div className="flex flex-col gap-2">{inner}</div>
              )}
            </li>
          );
        })}
      </ol>
      <p className="text-muted m-0 text-[13px] sm:hidden" aria-hidden>
        Step <span className="num">{current}</span> of 6: <span className="text-text">{STEPS[current - 1]}</span>
      </p>
    </nav>
  );
}

/* ---------- Aside: the one calm note about the setup login ---------- */

const Cred = ({ children }: { children: React.ReactNode }) => (
  <code className="text-text font-mono" translate="no">
    {children}
  </code>
);

export function SetupAside({ status }: { status: SetupStatus }) {
  const left = useMinutesLeft(status.windowEnd);
  if (status.viewer === "bootstrap") {
    if (left === 0)
      return (
        <Notice title="The setup login has closed">
          Restart the container, then sign in again with <Cred>admin</Cred> / <Cred>admin</Cred>. Your progress is kept.
        </Notice>
      );
    return (
      <Notice title="Temporary setup login">
        You&apos;re signed in as <Cred>admin</Cred>. It works until{" "}
        {status.windowEnd ? <SetupWindowTime iso={status.windowEnd} /> : "the end of setup"} and is removed when you
        finish. If time runs out, restart the container; your progress is kept.
      </Notice>
    );
  }
  return (
    <Notice title={`Signed in as ${status.owner?.email ?? "you"}`}>
      Every step is saved as you go. You can leave and come back.
    </Notice>
  );
}

/* ---------- Shared bits ---------- */

function StepTitle({ title, text }: { title: string; text: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeFocusNext()) ref.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-1">
      <h2 ref={ref} tabIndex={-1} className="m-0 text-[20px] leading-[26px] font-medium tracking-[-0.02em] outline-none">
        {title}
      </h2>
      <p className="text-muted m-0 text-[13px] leading-relaxed text-pretty">{text}</p>
    </div>
  );
}

function Err({ msg, title }: { msg: string; title?: string }) {
  if (!msg) return null;
  const relogin = /sign in again|session ended/i.test(msg);
  return (
    <Notice tone="error" title={title}>
      {msg}
      {relogin && (
        <>
          {" "}
          <Link href="/login?next=/setup" className="text-text underline underline-offset-4">
            Go to sign in
          </Link>
        </>
      )}
    </Notice>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap-reverse items-center justify-end gap-2 pt-1">{children}</div>;
}

/* ---------- 1 Account ---------- */

type AccountErrors = { name?: string; email?: string; pw?: string };

function AccountStep({ status, onDone }: { status: SetupStatus; onDone: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(status.owner?.name ?? "");
  const [email, setEmail] = useState(status.owner?.email ?? "");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [fe, setFe] = useState<AccountErrors>({});
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v: AccountErrors = {};
    if (!name.trim()) v.name = "Enter your name.";
    if (!email.trim()) v.email = "Enter your email.";
    else if (!EMAIL_RE.test(email.trim())) v.email = "Enter a valid email, like you@example.com.";
    v.pw = passwordProblem(pw) ?? undefined;
    setFe(v);
    if (v.name || v.email || v.pw) return focusFirstInvalid(form.current);
    setBusy(true);
    setError("");
    const r = await call(() => createOwner({ name, email, password: pw }));
    setBusy(false);
    if (!r.ok) {
      if (/email/i.test(r.error) && !/session/i.test(r.error)) {
        setFe({ email: r.error });
        return focusFirstInvalid(form.current);
      }
      return setError(r.error);
    }
    onDone();
  }

  return (
    <form ref={form} onSubmit={submit} noValidate method="post" className="flex flex-col gap-4">
      <StepTitle
        title="Create your account"
        text="This is the only account on this Command Center. You'll sign in with this email and password."
      />
      <div className="flex flex-wrap gap-3.5">
        <AuthField label="Name" error={fe.name} className="flex-[1_1_200px]">
          <TextInput
            name="name"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => (setName(e.target.value), setFe((f) => ({ ...f, name: undefined })))}
          />
        </AuthField>
        <AuthField label="Email" error={fe.email} className="flex-[1_1_240px]">
          <TextInput
            name="email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={email}
            onChange={(e) => (setEmail(e.target.value), setFe((f) => ({ ...f, email: undefined })))}
          />
        </AuthField>
      </div>
      <AuthField label="Password" error={fe.pw}>
        <PasswordInput
          name="new-password"
          autoComplete="new-password"
          required
          maxLength={128}
          value={pw}
          onChange={(e) => (setPw(e.target.value), setFe((f) => ({ ...f, pw: undefined })))}
        />
      </AuthField>
      <PasswordStrength value={pw} />
      {status.owner && !status.owner.verified && (
        <Notice>
          You started with <span className="text-text break-words">{status.owner.email}</span>. Saving replaces it, so
          you can fix a typo here.
        </Notice>
      )}
      <Err msg={error} />
      <Actions>
        <SubmitButton busy={busy} busyLabel="Creating account…">
          Create account
        </SubmitButton>
      </Actions>
    </form>
  );
}

/* ---------- 2 Email delivery ---------- */

function EmailStep({ status, onDone }: { status: SetupStatus; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <StepTitle
        title="Connect email"
        text={
          <>
            Command Center emails you to verify your address and to reset your password. Pick a provider; a test email
            goes to <span className="text-text break-words">{status.owner?.email}</span>.
          </>
        }
      />
      <SmtpForm initial={status.smtp} testTo={status.owner?.email ?? ""} onTest={saveEmailDelivery} onSaved={onDone} />
      {status.smtp?.verifiedAt && (
        <Actions>
          <PillButton variant="primary" onClick={onDone}>
            Continue
          </PillButton>
        </Actions>
      )}
    </div>
  );
}

/* ---------- 3 Verify ---------- */

function VerifyStep({ status, onChangeEmail }: { status: SetupStatus; onChangeEmail: () => void }) {
  const email = status.owner?.email ?? "";
  const form = useRef<HTMLFormElement>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [codeErr, setCodeErr] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [sentAt, setSentAt] = useState(status.verificationSentAt ? new Date(status.verificationSentAt).getTime() : 0);
  const [now, setNow] = useState(() => Date.now());
  const wait = sentAt ? Math.max(0, Math.ceil((sentAt + 60_000 - now) / 1000)) : 0;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    // The link may be opened on another device: poll and reload once verified.
    const p = setInterval(async () => {
      try {
        if (await pollVerified()) {
          markFocusNext();
          window.location.reload();
        }
      } catch {
        /* offline for a moment: try again on the next tick */
      }
    }, 4000);
    return () => {
      clearInterval(t);
      clearInterval(p);
    };
  }, []);

  async function verify(value = code) {
    const c = value.replace(/\D/g, "");
    if (c.length !== 6) {
      setCodeErr("Enter the 6-digit code from the email.");
      return focusFirstInvalid(form.current);
    }
    setBusy(true);
    setCodeErr("");
    setMsg(null);
    try {
      const r = await authClient.emailOtp.verifyEmail({ email, otp: c });
      if (r.error) {
        setBusy(false);
        setCodeErr(explainAuthError(r.error));
        return focusFirstInvalid(form.current);
      }
      window.location.reload();
    } catch {
      setBusy(false);
      setMsg({ tone: "error", text: OFFLINE });
    }
  }

  async function resend() {
    setSending(true);
    setMsg(null);
    const r = await call(() => resendVerification());
    setSending(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.error });
    setSentAt(Date.now());
    setNow(Date.now());
    setCode("");
    setCodeErr("");
    setMsg({ tone: "ok", text: `New email sent. Use the code from the newest one.` });
  }

  const target = <span className="text-text break-words">{email}</span>;

  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        void verify();
      }}
      noValidate
      method="post"
      className="flex flex-col gap-4"
    >
      {sentAt ? (
        <StepTitle
          title="Check your inbox"
          text={
            <>
              We sent a link and a 6-digit code to {target}. Open the link on any device, or type the code here. This
              page moves on by itself.
            </>
          }
        />
      ) : (
        <StepTitle title="Verify your email" text={<>Send a verification email to {target} to continue.</>} />
      )}
      {sentAt > 0 && (
        <>
          <AuthField label="Code" error={codeErr} className="max-w-[240px]">
            <CodeInput
              value={code}
              disabled={busy}
              onChange={(v) => {
                setCode(v);
                setCodeErr("");
                if (v.length === 6) void verify(v);
              }}
            />
          </AuthField>
          <p className="text-muted m-0 flex items-center gap-2 text-[13px]" role="status">
            <LoaderCircle size={14} aria-hidden className="text-blue animate-spin motion-reduce:animate-none" />
            Waiting for you to confirm…
          </p>
        </>
      )}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={onChangeEmail}
          className="text-muted hover:text-text cursor-pointer text-[13px] underline-offset-4 hover:underline"
        >
          Wrong email? Change it
        </button>
        <div className="flex flex-wrap gap-2">
          <PillButton
            type="button"
            variant={sentAt ? "outline" : "primary"}
            onClick={resend}
            disabled={wait > 0 || sending}
            aria-busy={sending || undefined}
          >
            {sending ? (
              <>
                <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
                Sending…
              </>
            ) : wait > 0 ? (
              <span className="num">Send again in {wait} s</span>
            ) : sentAt ? (
              "Send a new email"
            ) : (
              "Send verification email"
            )}
          </PillButton>
          {sentAt > 0 && (
            <SubmitButton busy={busy} busyLabel="Checking…">
              Verify
            </SubmitButton>
          )}
        </div>
      </div>
    </form>
  );
}

function CodeInput({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const f = useFieldProps();
  return (
    <input
      {...f}
      name="code"
      className={cn(inputClass, "num font-mono text-[18px] tracking-[0.35em]")}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      spellCheck={false}
      maxLength={6}
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
    />
  );
}

/* ---------- Owner sign-in (email verified via link, still on the setup login) ---------- */

function OwnerSignIn({ email }: { email: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [pw, setPw] = useState("");
  const [fe, setFe] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!pw) {
      setFe("Enter your password.");
      return focusFirstInvalid(form.current);
    }
    setFe("");
    setBusy(true);
    setError("");
    try {
      const r = await authClient.signIn.email({ email, password: pw });
      if (r.error) {
        setBusy(false);
        return setError(explainAuthError(r.error));
      }
      markFocusNext();
      window.location.reload();
    } catch {
      setBusy(false);
      setError(OFFLINE);
    }
  }
  return (
    <form ref={form} onSubmit={submit} noValidate method="post" className="flex flex-col gap-4">
      <StepTitle
        title="Email verified"
        text={
          <>
            Sign in as <span className="text-text break-words">{email}</span> with the password you chose to continue.
          </>
        }
      />
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <AuthField label="Password" error={fe}>
        <PasswordInput
          name="password"
          autoComplete="current-password"
          autoFocus
          value={pw}
          onChange={(e) => (setPw(e.target.value), setFe(""))}
        />
      </AuthField>
      <Err msg={error} />
      <Actions>
        <SubmitButton busy={busy} busyLabel="Signing in…">
          Sign in and continue
        </SubmitButton>
      </Actions>
    </form>
  );
}

/* ---------- 4 Basics ---------- */

const DATE_FORMATS = [
  { value: "DD.MM.YYYY", label: "31.12.2026" },
  { value: "YYYY-MM-DD", label: "2026-12-31" },
  { value: "MM/DD/YYYY", label: "12/31/2026" },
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
    setError("");
    const r = await call(() => saveBasics({ timezone: tz, language: lang, dateFormat: fmt }));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDone();
  }

  return (
    <form onSubmit={submit} method="post" className="flex flex-col gap-4">
      <StepTitle title="Basics" text="How dates and times look. You can change these later in Settings › Profile." />
      <div className="flex flex-wrap gap-3.5">
        <AuthField
          label="Time zone"
          className="flex-[1_1_240px]"
          hint={picked === null ? "Detected from this browser." : undefined}
        >
          <Select name="timezone" value={tz} onChange={setTz}>
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </Select>
        </AuthField>
        <AuthField label="Language" className="flex-[1_1_140px]">
          <Select name="language" value={lang} onChange={setLang}>
            <option value="en">English</option>
            <option value="de">Deutsch</option>
          </Select>
        </AuthField>
        <AuthField label="Date format" className="flex-[1_1_140px]">
          <Select name="date-format" value={fmt} onChange={setFmt}>
            {DATE_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </Select>
        </AuthField>
      </div>
      <Err msg={error} />
      <Actions>
        <SubmitButton busy={busy} busyLabel="Saving…">
          Save and continue
        </SubmitButton>
      </Actions>
    </form>
  );
}

function Select({
  value,
  onChange,
  name,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  name: string;
  children: React.ReactNode;
}) {
  const f = useFieldProps();
  return (
    <select {...f} name={name} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      {children}
    </select>
  );
}

/* ---------- 5 AI ---------- */

function AiStep({ status, onDone }: { status: SetupStatus; onDone: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"test" | "skip" | null>(null);
  const [fe, setFe] = useState("");
  const [error, setError] = useState("");

  async function run(skip: boolean) {
    if (!skip && !key.trim() && !status.ai.mask) {
      setFe("Paste a key, or choose Skip for now.");
      return focusFirstInvalid(form.current);
    }
    setFe("");
    setBusy(skip ? "skip" : "test");
    setError("");
    const r = await call(() => saveAi({ key, skip }));
    setBusy(null);
    if (!r.ok) return setError(r.error);
    onDone();
  }

  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        void run(false);
      }}
      noValidate
      method="post"
      className="flex flex-col gap-4"
    >
      <StepTitle
        title="Turn on AI (optional)"
        text="With an Anthropic API key, Command Center ranks news by urgency and writes summaries. Without one, these features stay off and the app says so."
      />
      <AuthField
        label="Anthropic API key"
        error={fe}
        hint={
          status.ai.verified && !key
            ? "A working key is saved. Leave empty to keep it."
            : "console.anthropic.com › API keys. It's tested before saving."
        }
      >
        <PasswordInput
          name="anthropic-key"
          autoComplete="off"
          placeholder={status.ai.mask ?? "sk-ant-…"}
          value={key}
          onChange={(e) => (setKey(e.target.value), setFe(""))}
        />
      </AuthField>
      <Err msg={error} title="The key didn't work" />
      <Actions>
        <PillButton type="button" variant="ghost" onClick={() => run(true)} disabled={!!busy}>
          {busy === "skip" ? "Skipping…" : "Skip for now"}
        </PillButton>
        <SubmitButton busy={busy === "test"} busyLabel="Testing key…" disabled={busy === "skip"}>
          Test key and continue
        </SubmitButton>
      </Actions>
    </form>
  );
}

/* ---------- 6 Finish ---------- */

const PROVIDER_NAMES = { resend: "Resend", gmail: "Gmail", custom: "Custom SMTP" } as const;

function DoneStep({ status }: { status: SetupStatus }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ token: string; endpoint: string } | null>(null);
  const [saved, setSaved] = useState(false);

  // The token is shown once: warn before leaving the page until the owner confirms they saved it.
  useEffect(() => {
    if (!result || saved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [result, saved]);

  async function finish() {
    setBusy(true);
    setError("");
    const r = await call(() => finishSetup());
    setBusy(false);
    if (!r.ok) return setError(r.error);
    markFocusNext();
    setResult((r as { data?: { token: string; endpoint: string } }).data!);
  }

  if (!result) {
    const rows: [string, React.ReactNode][] = [
      ["Name", status.owner?.name ?? "Missing"],
      ["Email", status.owner?.email ?? "Missing"],
      // Server and sender spelled out, so a changed SMTP config can't go unnoticed (SEC-AUTH-2).
      [
        "Email delivery",
        status.smtp
          ? `${PROVIDER_NAMES[status.smtp.provider]}, ${status.smtp.host}:${status.smtp.port}${status.smtp.from ? `, from ${status.smtp.from}` : ""}`
          : "Missing",
      ],
      ["Time zone", status.basics.timezone ?? "Not set"],
      ["AI", status.ai.verified ? "On" : "Off. Add a key any time in Settings › Email and API keys."],
    ];
    return (
      <div className="flex flex-col gap-4">
        <StepTitle
          title="Ready to finish"
          text="Finishing removes the temporary setup login and creates your MCP token for Claude Desktop."
        />
        <dl className="border-line divide-line rounded-inner m-0 flex flex-col divide-y border">
          {rows.map(([k, v]) => (
            <div key={k} className="flex flex-wrap gap-x-4 gap-y-0.5 px-4 py-2.5 text-[13px]">
              <dt className="text-muted basis-full sm:w-[120px] sm:basis-auto sm:shrink-0">{k}</dt>
              <dd className="text-text m-0 min-w-0 flex-1 break-words">{v}</dd>
            </div>
          ))}
        </dl>
        <Err msg={error} />
        <Actions>
          <PillButton variant="primary" onClick={finish} disabled={busy} aria-busy={busy || undefined}>
            {busy && <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />}
            {busy ? "Finishing…" : "Finish setup"}
          </PillButton>
        </Actions>
      </div>
    );
  }

  const config = claudeDesktopConfig(result.endpoint, result.token);
  return (
    <div className="flex flex-col gap-4">
      <StepTitle
        key="all-set"
        title="You're all set"
        text="Copy your MCP token now: it's shown only this once. You can create a new one any time in Settings › Claude and MCP."
      />
      <CopyBlock label="MCP token" value={result.token} />
      <CopyBlock label="Claude Desktop config (claude_desktop_config.json)" value={config} pre />
      <label className="flex cursor-pointer items-center gap-3 text-[13px]">
        <input
          type="checkbox"
          name="token-saved"
          aria-label="I saved the token somewhere safe"
          className="accent-blue h-4 w-4 cursor-pointer"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        I saved the token somewhere safe
      </label>
      <Actions>
        <PillButton variant="primary" disabled={!saved} onClick={() => router.push("/")}>
          Open Command Center
        </PillButton>
      </Actions>
    </div>
  );
}

function CopyBlock({ label, value, pre }: { label: string; value: string; pre?: boolean }) {
  const box = useRef<HTMLElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "selected">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      // No clipboard API (plain http on a LAN address): select the text so ⌘C / Ctrl+C works.
      const sel = window.getSelection();
      if (box.current && sel) {
        const range = document.createRange();
        range.selectNodeContents(box.current);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      setState("selected");
    }
    setTimeout(() => setState("idle"), 2500);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="lbl">{label}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${label}`}
          className="text-muted hover:text-text hover:bg-card-hover rounded-inner -mr-2 flex h-8 cursor-pointer items-center gap-1.5 px-2 text-[12px] transition-colors duration-150"
        >
          {state === "copied" ? <Check size={14} aria-hidden className="text-ok" /> : <Copy size={14} aria-hidden />}
          <span aria-live="polite">
            {state === "copied" ? "Copied" : state === "selected" ? "Selected: press ⌘C or Ctrl+C" : "Copy"}
          </span>
        </button>
      </div>
      <div className="bg-inner border-line rounded-inner border p-3">
        {pre ? (
          <pre
            ref={box as React.RefObject<HTMLPreElement>}
            className="m-0 max-h-[240px] overflow-auto font-mono text-[12px] leading-relaxed"
            translate="no"
          >
            {value}
          </pre>
        ) : (
          <code ref={box} className="block font-mono text-[13px] break-all" translate="no">
            {value}
          </code>
        )}
      </div>
    </div>
  );
}
