"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthFrame, Notice } from "@/components/auth/AuthFrame";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";

function ResetForm() {
  const sp = useSearchParams();
  const router = useRouter();
  const token = sp.get("token");
  const invalid = sp.get("error") === "INVALID_TOKEN" || !token;
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (invalid)
    return (
      <Notice tone="accent">
        This reset link is invalid, expired or already used.{" "}
        <Link href="/forgot-password" className="underline">
          Request a new one
        </Link>
        .
      </Notice>
    );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 12) return setError("Use at least 12 characters.");
    if (pw !== pw2) return setError("The passwords don't match.");
    setBusy(true);
    const r = await authClient.resetPassword({ newPassword: pw, token: token! });
    setBusy(false);
    if (r.error) return setError(r.error.message || "This link is invalid, expired or already used.");
    router.push("/login?reset=1");
  }

  return (
    <form onSubmit={submit} className="bg-card border-border flex flex-col gap-4 rounded-[24px] border px-7 py-6">
      <Field label="New password" hint="12 to 128 characters.">
        <input
          className={fieldClass}
          type="password"
          autoComplete="new-password"
          autoFocus
          maxLength={128}
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
      </Field>
      <PasswordStrength value={pw} />
      <Field label="Repeat password">
        <input
          className={fieldClass}
          type="password"
          autoComplete="new-password"
          maxLength={128}
          value={pw2}
          onChange={(e) => setPw2(e.target.value)}
        />
      </Field>
      {error && <Notice tone="accent">{error}</Notice>}
      <div className="flex justify-end">
        <PillButton type="submit" variant="primary" disabled={busy}>
          {busy ? "Saving…" : "Set new password"}
        </PillButton>
      </div>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthFrame>
      <div className="flex flex-col gap-2">
        <span className="lbl">Account</span>
        <h1 className="big text-[40px]">New password</h1>
      </div>
      <Suspense>
        <ResetForm />
      </Suspense>
    </AuthFrame>
  );
}
