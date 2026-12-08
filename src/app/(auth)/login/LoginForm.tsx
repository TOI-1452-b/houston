"use client";
import Link from "next/link";
import { useState } from "react";
import { Notice } from "@/components/auth/AuthFrame";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";

type Err = { code?: string; message?: string; status?: number } | null;

function explain(e: Err): string {
  if (!e) return "";
  if (e.code === "EMAIL_NOT_VERIFIED") return "Your email isn't verified yet. Open the link in the verification email.";
  if (e.status === 429) return "Too many attempts. Wait a minute and try again.";
  return e.message || "Sign-in failed.";
}

export function LoginForm({ next, setupDone }: { next: string; setupDone: boolean }) {
  const [id, setId] = useState("");
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "totp">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const done = () => window.location.assign(next);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (step === "totp") {
        const c = code.replace(/\s/g, "");
        // 6 digits = authenticator app; anything else = one of the backup codes.
        const r = /^\d{6}$/.test(c)
          ? await authClient.twoFactor.verifyTotp({ code: c, trustDevice: true })
          : await authClient.twoFactor.verifyBackupCode({ code: c, trustDevice: true });
        if (r.error) return setError(explain(r.error));
        return done();
      }
      const ident = id.trim();
      const r = ident.includes("@")
        ? await authClient.signIn.email({ email: ident, password: pw })
        : await authClient.signIn.username({ username: ident, password: pw });
      if (r.error) return setError(explain(r.error));
      if ((r.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setStep("totp");
        return;
      }
      done();
    } finally {
      setBusy(false);
    }
  }

  async function passkey() {
    setError("");
    const r = await authClient.signIn.passkey();
    if (r?.error) return setError(explain(r.error));
    done();
  }

  return (
    <form onSubmit={submit} className="bg-card border-border flex flex-col gap-4 rounded-[24px] border px-7 py-6">
      {step === "password" ? (
        <>
          <Field label={setupDone ? "Email" : "Email or username"}>
            <input
              className={fieldClass}
              type={setupDone ? "email" : "text"}
              autoComplete="username"
              autoFocus
              required
              value={id}
              onChange={(e) => setId(e.target.value)}
            />
          </Field>
          <Field label="Password">
            <input
              className={fieldClass}
              type="password"
              autoComplete="current-password"
              required
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
          </Field>
        </>
      ) : (
        <Field label="Code from your authenticator app" hint="Or one of your backup codes.">
          <input
            className={fieldClass}
            autoComplete="one-time-code"
            autoFocus
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
      )}
      {error && <Notice tone="accent">{error}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <Link href="/forgot-password" className="text-muted hover:text-text text-[13px]">
          Forgot password?
        </Link>
        <div className="flex gap-2">
          {setupDone && step === "password" && (
            <PillButton type="button" variant="ghost" onClick={passkey}>
              Passkey
            </PillButton>
          )}
          <PillButton type="submit" variant="primary" disabled={busy}>
            {busy ? "Signing in…" : step === "totp" ? "Verify" : "Sign in"}
          </PillButton>
        </div>
      </div>
    </form>
  );
}
