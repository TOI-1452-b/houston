"use client";
import Link from "next/link";
import { useState } from "react";
import { AuthFrame, Notice } from "@/components/auth/AuthFrame";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await authClient.requestPasswordReset({ email: email.trim(), redirectTo: "/reset-password" });
    setBusy(false);
    if (r.error) return setError(r.error.status === 429 ? "Too many attempts. Wait a minute." : r.error.message || "Failed.");
    setSent(true);
  }

  return (
    <AuthFrame>
      <div className="flex flex-col gap-2">
        <span className="lbl">Account</span>
        <h1 className="big text-[40px]">Forgot password</h1>
      </div>
      {sent ? (
        <Notice tone="ok">
          If this is the owner&apos;s email, a reset link is on its way. It works once and expires in 1 hour.
        </Notice>
      ) : (
        <form onSubmit={submit} className="bg-card border-border flex flex-col gap-4 rounded-[24px] border px-7 py-6">
          <Field label="Email">
            <input
              className={fieldClass}
              type="email"
              autoComplete="email"
              autoFocus
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          {error && <Notice tone="accent">{error}</Notice>}
          <div className="flex justify-end">
            <PillButton type="submit" variant="primary" disabled={busy}>
              {busy ? "Sending…" : "Send reset link"}
            </PillButton>
          </div>
        </form>
      )}
      <p className="text-muted text-[13px]">
        No access to your email? Open the container terminal and run <code className="font-mono">cli reset-owner</code>.{" "}
        <Link href="/login" className="hover:text-text underline">
          Back to sign in
        </Link>
      </p>
    </AuthFrame>
  );
}
