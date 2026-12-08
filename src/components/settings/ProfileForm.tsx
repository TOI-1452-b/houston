"use client";
import { useState } from "react";
import { Notice } from "@/components/auth/AuthFrame";
import { Chip, Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { changeEmail, saveProfile, type ProfileInput } from "@/server/auth/actions";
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
    if (!r.ok) return r.error;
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
          <input className={fieldClass} value={v.name} onChange={set("name")} autoComplete="name" />
        </Field>
        <label className="flex min-w-0 flex-[1_1_240px] flex-col gap-1">
          <span className="lbl flex items-center justify-between gap-2">
            Email
            {email && (
              <Chip tone={verified ? "ok" : "accent"} className="px-2 py-0 tracking-normal normal-case">
                {verified ? "verified" : "not verified"}
              </Chip>
            )}
          </span>
          <div className="flex gap-2">
            <input
              className={fieldClass}
              type="email"
              value={newEmail}
              disabled={!email}
              onChange={(e) => {
                setNewEmail(e.target.value);
                setEmailMsg(null);
              }}
            />
            {emailChanged && (
              <PillButton type="button" size="sm" onClick={sendEmailChange} disabled={busy}>
                Verify
              </PillButton>
            )}
          </div>
          <span className="text-muted text-xs">
            {email ? "Changing it needs re-verification by mail." : "No signed-in user (DEV_AUTH_BYPASS)."}
          </span>
        </label>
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
