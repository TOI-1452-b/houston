"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Notice } from "@/components/auth/AuthFrame";
import { SmtpForm } from "@/components/auth/SmtpForm";
import { Chip, PillButton, fieldClass } from "@/components/ui/primitives";
import { saveAnthropic, saveSmtp } from "@/server/auth/actions";
import type { SmtpPublic } from "@/server/auth/mail";
import { useSectionSave } from "./save-context";

export function EmailKeysForm({
  smtp,
  testTo,
  anthropic,
}: {
  smtp: SmtpPublic | null;
  testTo: string;
  anthropic: { mask: string | null; verified: boolean };
}) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-5">
      <SmtpForm initial={smtp} testTo={testTo} onTest={saveSmtp} onSaved={() => router.refresh()} saveId="email:smtp" />
      <div className="bg-line h-px" />
      <AnthropicKey initial={anthropic} onSaved={() => router.refresh()} />
    </div>
  );
}

function AnthropicKey({
  initial,
  onSaved,
}: {
  initial: { mask: string | null; verified: boolean };
  onSaved: () => void;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const ok = result ? result.ok : initial.verified;

  async function test(): Promise<string | void> {
    setBusy(true);
    const r = await saveAnthropic(key);
    setBusy(false);
    setResult(r.ok ? { ok: true, text: "Key works and is saved." } : { ok: false, text: r.error });
    if (!r.ok) return r.error;
    setKey("");
    onSaved();
  }

  useSectionSave("email:anthropic", !!key, test);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="anthropic-key" className="lbl flex justify-between gap-3">
        Anthropic API key
        <span>Used for urgency scoring and summaries</span>
      </label>
      <div className="flex items-center gap-2">
        <input
          id="anthropic-key"
          className={fieldClass}
          type="password"
          autoComplete="off"
          placeholder={initial.mask ?? "sk-ant-…"}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setResult(null);
          }}
        />
        <Chip tone={ok ? "ok" : "muted"} dot>
          {ok ? "Connected" : initial.mask ? "Not working" : "Off"}
        </Chip>
        <PillButton type="button" onClick={() => void test()} disabled={busy || (!key && !initial.mask)}>
          {busy ? "Testing…" : "Test"}
        </PillButton>
      </div>
      {!initial.mask && !result && (
        <span className="text-muted text-xs">Without a key, scoring and summaries are switched off.</span>
      )}
      {result && <Notice tone={result.ok ? "ok" : "accent"}>{result.text}</Notice>}
    </div>
  );
}
