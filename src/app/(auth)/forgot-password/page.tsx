"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { AuthFrame, AuthTitle, Notice } from "@/components/auth/AuthFrame";
import { explainAuthError, OFFLINE } from "@/components/auth/auth-errors";
import { AuthField, EMAIL_RE, SubmitButton, TextInput, focusFirstInvalid } from "@/components/auth/fields";
import { PillButton } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";

export default function ForgotPasswordPage() {
  const form = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldErr, setFieldErr] = useState("");
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = email.trim();
    const fe = !v ? "Enter your email." : !EMAIL_RE.test(v) ? "Enter a valid email, like you@example.com." : "";
    setFieldErr(fe);
    if (fe) return focusFirstInvalid(form.current);
    setBusy(true);
    setError("");
    try {
      // Same answer for every address: the page never tells whether an account exists.
      const r = await authClient.requestPasswordReset({ email: v, redirectTo: "/reset-password" });
      if (r.error) return setError(explainAuthError(r.error));
      setSentTo(v);
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      <AuthTitle
        title="Reset your password"
        summary={sentTo ? undefined : "Enter your account email and we'll send you a link to choose a new password."}
      />
      {sentTo ? (
        <>
          <Notice tone="ok" title="Check your inbox">
            If <span className="text-text break-words">{sentTo}</span> is the account email, a reset link is on its way.
            It works once, for 1 hour. Nothing there after a few minutes? Check spam.
          </Notice>
          <div className="flex flex-wrap gap-2">
            <PillButton type="button" onClick={() => setSentTo("")}>
              Use another email
            </PillButton>
          </div>
        </>
      ) : (
        <form
          ref={form}
          onSubmit={submit}
          noValidate
          method="post"
          aria-label="Reset password"
          data-card=""
        className="bg-card border-border rounded-card flex flex-col gap-4 border p-6 max-sm:p-4"
        >
          <AuthField label="Email" error={fieldErr}>
            <TextInput
              name="email"
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              value={email}
              onChange={(e) => (setEmail(e.target.value), setFieldErr(""))}
            />
          </AuthField>
          {error && <Notice tone="error">{error}</Notice>}
          <SubmitButton busy={busy} busyLabel="Sending link…">
            Send reset link
          </SubmitButton>
        </form>
      )}
      <p className="text-muted m-0 text-[13px] leading-relaxed">
        No access to that inbox? Open a terminal in the container and run{" "}
        <code className="text-text font-mono" translate="no">
          cli reset-owner
        </code>
        .
      </p>
      <Link
        href="/login"
        className="text-muted hover:text-text self-start text-[13px] underline-offset-4 hover:underline"
      >
        Back to sign in
      </Link>
    </AuthFrame>
  );
}
