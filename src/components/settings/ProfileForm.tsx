"use client";
import Link from "next/link";
import { useState } from "react";
import { Notice } from "@/components/auth/AuthFrame";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { changeEmail, saveProfile, type ProfileInput } from "@/server/auth/actions";
import { cn } from "@/lib/cn";
import { useSectionSave } from "./save-context";

export function ProfileForm({
  initial,
  email,
  verified,
  zones,
}: {
  zones: string[];
  initial: ProfileInput;
  email: string | null;
  verified: boolean;
}) {
  const [saved, setSaved] = useState(initial);
  const [v, setV] = useState(initial);
  const dirty = (Object.keys(v) as (keyof ProfileInput)[]).some((k) => v[k] !== saved[k]);
  const set = (k: keyof ProfileInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((x) => ({ ...x, [k]: e.target.value }));

  useSectionSave("profile", dirty, async () => {
    const r = await saveProfile(v);
    if (!r.ok) return r.error === "Not signed in." ? "Sign in to save your profile." : r.error;
    setSaved(v);
  });

  const [newEmail, setNewEmail] = useState(email ?? "");
  const [emailMsg, setEmailMsg] = useState<{ tone: "ok" | "accent"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const emailChanged = !!email && newEmail.trim().toLowerCase() !== email;

  async function sendEmailChange() {
    setBusy(true);
    const r = await changeEmail(newEmail);
    setBusy(false);
    setEmailMsg(
      r.ok
        ? { tone: "ok", text: `Verification link sent to ${newEmail.trim()}. The address changes once you open it.` }
        : { tone: "accent", text: r.error },
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3.5">
        <Field label="Name" className="flex-[1_1_240px]" hint="Used in the greeting.">
          <input
            className={fieldClass}
            value={v.name}
            onChange={set("name")}
            autoComplete="name"
            placeholder="Your name"
          />
        </Field>
        <Field
          label="Email"
          className="flex-[1_1_240px]"
          hint={
            email ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("inline-flex items-center gap-1.5", verified ? "text-ok" : "text-accent")}>
                  <span className="size-1.5 rounded-full bg-current" aria-hidden />
                  {verified ? "Verified" : "Not verified"}
                </span>
                <span>Changing it needs a new verification by mail.</span>
              </span>
            ) : (
              <>
                <Link href="/login?next=%2Fsettings" className="text-text underline-offset-2 hover:underline">
                  Sign in
                </Link>{" "}
                to see and change your email address.
              </>
            )
          }
        >
          <div className="flex gap-2">
            <input
              className={fieldClass}
              type="email"
              autoComplete="email"
              spellCheck={false}
              value={newEmail}
              disabled={!email}
              placeholder={email ? undefined : "Not signed in"}
              onChange={(e) => {
                setNewEmail(e.target.value);
                setEmailMsg(null);
              }}
            />
            {emailChanged && (
              <PillButton
                type="button"
                size="sm"
                className="h-auto self-stretch"
                onClick={sendEmailChange}
                disabled={busy}
              >
                {busy ? "Sending…" : "Verify"}
              </PillButton>
            )}
          </div>
        </Field>
      </div>
      {emailMsg && <Notice tone={emailMsg.tone}>{emailMsg.text}</Notice>}
      <div className="flex flex-wrap gap-3.5">
        <Field label="Time zone" className="flex-[1_1_200px]">
          <select className={fieldClass} value={v.timezone} onChange={set("timezone")}>
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </Field>
        <Field label="Language" className="flex-[1_1_140px]">
          <select className={fieldClass} value={v.language} onChange={set("language")}>
            <option value="en">English</option>
            <option value="de">Deutsch</option>
          </select>
        </Field>
        <Field label="Date format" className="flex-[1_1_140px]">
          <select className={fieldClass} value={v.dateFormat} onChange={set("dateFormat")}>
            <option value="DD.MM.YYYY">08.12.2026</option>
            <option value="YYYY-MM-DD">2026-12-08</option>
            <option value="MM/DD/YYYY">12/08/2026</option>
          </select>
        </Field>
        <Field label="Week starts" className="flex-[1_1_120px]">
          <select className={fieldClass} value={v.weekStart} onChange={set("weekStart")}>
            <option value="monday">Monday</option>
            <option value="sunday">Sunday</option>
          </select>
        </Field>
      </div>
    </div>
  );
}
