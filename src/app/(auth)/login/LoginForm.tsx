"use client";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Notice } from "@/components/auth/AuthFrame";
import { explainAuthError, OFFLINE, retryAfterOf, type AuthErr } from "@/components/auth/auth-errors";
import {
  AuthField,
  EMAIL_RE,
  PasswordInput,
  SubmitButton,
  TextInput,
  focusFirstInvalid,
} from "@/components/auth/fields";
import { PillButton } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";

type Errors = { id?: string; pw?: string; code?: string };

export function LoginForm({ next, setupDone }: { next: string; setupDone: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const [id, setId] = useState("");
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "totp">("password");
  const [busy, setBusy] = useState(false);
  const [fieldErr, setFieldErr] = useState<Errors>({});
  const [error, setError] = useState("");
  // Rate limit (Better Auth: 3 sign-ins per 10 s): count down instead of letting the user hammer.
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(0);
  const wait = Math.max(0, Math.ceil((waitUntil - now) / 1000));

  useEffect(() => {
    if (!waitUntil) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t >= waitUntil) {
        setWaitUntil(0);
        setError("");
      }
    };
    tick();
    const h = setInterval(tick, 500);
    return () => clearInterval(h);
  }, [waitUntil]);

  const done = () => window.location.assign(next);

  /** Shows an auth error; starts the countdown on 429. */
  function fail(e: AuthErr, res?: Response) {
    const retry = retryAfterOf(res);
    if (e?.status === 429) {
      // The button counts down; the message doesn't repeat the number (it would go stale).
      setWaitUntil(Date.now() + (retry ?? 10) * 1000);
      const s = retry ?? 10;
      const when = s <= 90 ? "in a few seconds" : `in about ${Math.ceil(s / 60)} minutes`;
      return setError(`Too many attempts. Sign-in unlocks ${when}.`);
    }
    setError(explainAuthError(e));
  }

  function validate(): Errors {
    if (step === "totp") return code.replace(/\s/g, "") ? {} : { code: "Enter the 6-digit code or a backup code." };
    const e: Errors = {};
    const ident = id.trim();
    if (!ident) e.id = setupDone ? "Enter your email." : "Enter your email, or admin for the setup login.";
    else if (setupDone && !EMAIL_RE.test(ident)) e.id = "Enter a valid email, like you@example.com.";
    if (!pw) e.pw = "Enter your password.";
    return e;
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (busy || wait > 0) return;
    const v = validate();
    setFieldErr(v);
    if (Object.keys(v).length) return focusFirstInvalid(form.current);
    setBusy(true);
    setError("");
    let res: Response | undefined;
    const fetchOptions = { onError: (ctx: { response: Response }) => void (res = ctx.response) };
    try {
      if (step === "totp") {
        const c = code.replace(/\s/g, "");
        // 6 digits = authenticator app; anything else = one of the backup codes.
        const r = /^\d{6}$/.test(c)
          ? await authClient.twoFactor.verifyTotp({ code: c, trustDevice: true, fetchOptions })
          : await authClient.twoFactor.verifyBackupCode({ code: c, trustDevice: true, fetchOptions });
        if (r.error) return fail(r.error, res);
        return done();
      }
      const ident = id.trim();
      const r = ident.includes("@")
        ? await authClient.signIn.email({ email: ident, password: pw, fetchOptions })
        : await authClient.signIn.username({ username: ident, password: pw, fetchOptions });
      if (r.error) return fail(r.error, res);
      if ((r.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setStep("totp");
        return;
      }
      done();
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  async function passkey() {
    setError("");
    try {
      const r = await authClient.signIn.passkey();
      if (r?.error) {
        // The browser dialog was closed: not an error worth showing.
        if (/cancel|abort|not allowed/i.test(r.error.message ?? "")) return;
        return fail(r.error);
      }
      done();
    } catch {
      setError(OFFLINE);
    }
  }

  const blocked = wait > 0;

  return (
    <form
      ref={form}
      onSubmit={submit}
      noValidate
      method="post"
      aria-label="Sign in"
      data-card=""
        className="bg-card border-border rounded-card flex flex-col gap-4 border p-6 max-sm:p-4"
    >
      {step === "password" ? (
        <>
          <AuthField label={setupDone ? "Email" : "Email or username"} error={fieldErr.id}>
            <TextInput
              name="username"
              type={setupDone ? "email" : "text"}
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              value={id}
              onChange={(e) => (setId(e.target.value), setFieldErr((f) => ({ ...f, id: undefined })))}
            />
          </AuthField>
          <AuthField label="Password" error={fieldErr.pw}>
            <PasswordInput
              name="password"
              autoComplete="current-password"
              required
              value={pw}
              onChange={(e) => (setPw(e.target.value), setFieldErr((f) => ({ ...f, pw: undefined })))}
            />
          </AuthField>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-[17px] font-medium">Two-step verification</h2>
            <p className="text-muted m-0 text-[13px]">Enter the code from your authenticator app.</p>
          </div>
          <AuthField label="Code" hint="Lost your phone? Enter one of your backup codes instead." error={fieldErr.code}>
            <TextInput
              name="code"
              className="num font-mono tracking-[0.2em]"
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              value={code}
              onChange={(e) => (setCode(e.target.value), setFieldErr({}))}
            />
          </AuthField>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-col gap-3 pt-1">
        <SubmitButton busy={busy} busyLabel={step === "totp" ? "Checking…" : "Signing in…"} disabled={blocked}>
          {blocked ? `Try again in ${wait > 90 ? `${Math.ceil(wait / 60)} min` : `${wait} s`}` : step === "totp" ? "Verify" : "Sign in"}
        </SubmitButton>
        {setupDone && step === "password" && (
          <PillButton type="button" variant="outline" onClick={passkey}>
            <KeyRound size={15} aria-hidden />
            Sign in with a passkey
          </PillButton>
        )}
      </div>
      {(step === "totp" || setupDone) && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
          {step === "totp" ? (
            <button
              type="button"
              className="text-muted hover:text-text cursor-pointer underline-offset-4 hover:underline"
              onClick={() => {
                setStep("password");
                setCode("");
                setError("");
              }}
            >
              Use another account
            </button>
          ) : setupDone ? (
            <Link href="/forgot-password" className="text-muted hover:text-text underline-offset-4 hover:underline">
              Forgot password?
            </Link>
          ) : null}
        </div>
      )}
    </form>
  );
}
