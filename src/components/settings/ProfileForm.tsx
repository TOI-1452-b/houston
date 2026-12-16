"use client";
import Link from "next/link";
import { useState } from "react";
import { Notice } from "@/components/auth/AuthFrame";
import { PillButton, fieldClass } from "@/components/ui/primitives";
import { ModeSwitch } from "@/components/ui/mode";
import { SettingRow } from "./rows";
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

  const select = cn(fieldClass, "sm:w-[260px]");
  return (
    <div className="flex flex-col">
      <SettingRow id="profile-name" title="Name" description="Used in the greeting." htmlFor="profile-name-input">
        <input
          id="profile-name-input"
          className={select}
          value={v.name}
          onChange={set("name")}
          autoComplete="name"
          placeholder="Your name"
        />
      </SettingRow>
      <SettingRow
        id="profile-email"
        title="Email address"
        htmlFor="profile-email-input"
        description={
          email ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn("font-medium", verified ? "text-ok" : "text-accent-text")}>
                {verified ? "Verified" : "Not verified"}
              </span>
              <span>Changing it needs a new verification by mail.</span>
            </span>
          ) : (
            <>
              <Link
                href="/login?next=%2F%3Fsettings%3Dprofile.email"
                className="text-text underline-offset-2 hover:underline"
              >
                Sign in
              </Link>{" "}
              to see and change your email address.
            </>
          )
        }
      >
        <div className="flex w-full gap-2 sm:w-auto">
          <input
            id="profile-email-input"
            className={select}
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
      </SettingRow>
      {emailMsg && (
        <div className="pb-3.5">
          <Notice tone={emailMsg.tone}>{emailMsg.text}</Notice>
        </div>
      )}
      <SettingRow
        id="profile-timezone"
        title="Time zone"
        description="Times and reminders use it."
        htmlFor="profile-tz"
      >
        <select id="profile-tz" className={select} value={v.timezone} onChange={set("timezone")}>
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </select>
      </SettingRow>
      <SettingRow
        id="profile-language"
        title="Language"
        description="For summaries and the voice briefing."
        htmlFor="profile-lang"
      >
        <select id="profile-lang" className={select} value={v.language} onChange={set("language")}>
          <option value="en">English</option>
          <option value="de">Deutsch</option>
        </select>
      </SettingRow>
      <SettingRow
        id="profile-date-format"
        title="Date format"
        description="How dates show everywhere."
        htmlFor="profile-date"
      >
        <select id="profile-date" className={select} value={v.dateFormat} onChange={set("dateFormat")}>
          <option value="DD.MM.YYYY">08.12.2026</option>
          <option value="YYYY-MM-DD">2026-12-08</option>
          <option value="MM/DD/YYYY">12/08/2026</option>
        </select>
      </SettingRow>
      <SettingRow
        id="profile-week-start"
        title="Week starts on"
        description="Calendar weeks and the week view."
        htmlFor="profile-week"
      >
        <select id="profile-week" className={select} value={v.weekStart} onChange={set("weekStart")}>
          <option value="monday">Monday</option>
          <option value="sunday">Sunday</option>
        </select>
      </SettingRow>
      {/* Per device, applied at once (localStorage), so it is not part of the section's Save. */}
      <SettingRow
        id="profile-colour-mode"
        title="Colour mode"
        description="Dark, light, or follow this device. Saved on this device only."
      >
        <ModeSwitch />
      </SettingRow>
    </div>
  );
}
