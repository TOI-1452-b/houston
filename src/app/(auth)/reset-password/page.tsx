"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useRef, useState } from "react";
import { AuthFrame, AuthTitle, Notice } from "@/components/auth/AuthFrame";
import { explainAuthError, OFFLINE } from "@/components/auth/auth-errors";
import { AuthField, PasswordInput, SubmitButton, focusFirstInvalid } from "@/components/auth/fields";
import { PasswordStrength, passwordProblem } from "@/components/auth/PasswordStrength";
import { PillLink } from "@/components/ui/primitives";
import { authClient } from "@/lib/auth-client";

function LinkInvalid() {
  return (
    <>
      <Notice tone="error" title="The link was already used or is older than 1 hour">
        Request a new one and open the newest email.
      </Notice>
      <div className="flex flex-wrap gap-2">
        <PillLink href="/forgot-password" variant="primary">
          Request a new link
        </PillLink>
        <PillLink href="/login" variant="ghost">
          Back to sign in
        </PillLink>
      </div>
    </>
  );
}

function ResetForm() {
  const sp = useSearchParams();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const token = sp.get("token");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldErr, setFieldErr] = useState<{ pw?: string; pw2?: string }>({});
  const [error, setError] = useState("");
  const [dead, setDead] = useState(sp.get("error") === "INVALID_TOKEN" || !token);

  if (dead)
    return (
      <>
        <AuthTitle title="This reset link no longer works" />
        <LinkInvalid />
      </>
    );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const fe: typeof fieldErr = {};
    fe.pw = passwordProblem(pw) ?? undefined;
    if (!fe.pw && pw !== pw2) fe.pw2 = "The two passwords don't match.";
    setFieldErr(fe);
    if (fe.pw || fe.pw2) return focusFirstInvalid(form.current);
    setBusy(true);
    setError("");
    try {
      const r = await authClient.resetPassword({ newPassword: pw, token: token! });
      if (r.error) {
        if (r.error.code === "INVALID_TOKEN" || r.error.status === 400) return setDead(true);
        return setError(explainAuthError(r.error));
      }
      router.push("/login?reset=1");
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <AuthTitle title="Choose a new password" summary="You'll be signed out on all other devices." />
      <form
        ref={form}
        onSubmit={submit}
        noValidate
        method="post"
        aria-label="New password"
        data-card=""
        className="bg-card border-border rounded-card flex flex-col gap-4 border p-6 max-sm:p-4"
      >
        <AuthField label="New password" error={fieldErr.pw}>
          <PasswordInput
            name="new-password"
            autoComplete="new-password"
            autoFocus
            maxLength={128}
            required
            value={pw}
            onChange={(e) => (setPw(e.target.value), setFieldErr((f) => ({ ...f, pw: undefined })))}
          />
        </AuthField>
        <PasswordStrength value={pw} />
        <AuthField label="Repeat new password" error={fieldErr.pw2}>
          <PasswordInput
            name="confirm-password"
            autoComplete="new-password"
            maxLength={128}
            required
            value={pw2}
            onChange={(e) => (setPw2(e.target.value), setFieldErr((f) => ({ ...f, pw2: undefined })))}
          />
        </AuthField>
        {error && <Notice tone="error">{error}</Notice>}
        <SubmitButton busy={busy} busyLabel="Saving…">
          Set new password
        </SubmitButton>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthFrame>
      <Suspense>
        <ResetForm />
      </Suspense>
    </AuthFrame>
  );
}
