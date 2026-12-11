"use server";
// Server actions for Settings › Profile, Email & API keys, Security (VITA-113). Owner only.
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { session as sessionTable, user } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { auth } from "./auth";
import { logSettingsChange, saveAnthropicKey, testAndSaveSmtp, type ActionResult, type SmtpInput } from "./keys";
import { assertOwner, assertOwnerOrDevBypass } from "./session";
import { getOwner } from "./state";
import { settingsHref } from "@/lib/settings-sections";

async function run<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const DATE_FORMATS = ["DD.MM.YYYY", "YYYY-MM-DD", "MM/DD/YYYY"];

export type ProfileInput = {
  name: string;
  timezone: string;
  language: string;
  dateFormat: string;
  weekStart: string;
};

const PROFILE_DEFAULTS: Partial<Record<keyof ProfileInput, string>> = {
  timezone: "Europe/Berlin",
  language: "en",
  dateFormat: "DD.MM.YYYY",
  weekStart: "monday",
};

const PROFILE_LABELS: Record<keyof ProfileInput, string> = {
  name: "name",
  timezone: "time zone",
  language: "language",
  dateFormat: "date format",
  weekStart: "week start",
};

export async function saveProfile(input: ProfileInput): Promise<ActionResult> {
  return run(async () => {
    const s = await assertOwnerOrDevBypass();
    const name = input.name.trim();
    if (!name) return { ok: false, error: "Name can't be empty." };
    try {
      new Intl.DateTimeFormat("en", { timeZone: input.timezone });
    } catch {
      return { ok: false, error: "Unknown time zone." };
    }
    const next: ProfileInput = {
      name,
      timezone: input.timezone,
      language: input.language === "de" ? "de" : "en",
      dateFormat: DATE_FORMATS.includes(input.dateFormat) ? input.dateFormat : "DD.MM.YYYY",
      weekStart: input.weekStart === "sunday" ? "sunday" : "monday",
    };
    const changed: string[] = [];
    for (const k of Object.keys(next) as (keyof ProfileInput)[]) {
      const prev = await getSetting<string | null>(`profile.${k}`, PROFILE_DEFAULTS[k] ?? null);
      if (prev !== next[k]) {
        await setSetting(`profile.${k}`, next[k]);
        changed.push(PROFILE_LABELS[k]);
      }
    }
    if (s && changed.includes("name")) await db.update(user).set({ name, updatedAt: new Date() }).where(eq(user.id, s.user.id));
    await logSettingsChange(changed);
    revalidatePath("/", "layout");
    return { ok: true };
  });
}

/** Sends a verification link to the new address; the email changes only after it is opened. */
export async function changeEmail(newEmail: string): Promise<ActionResult> {
  return run(async () => {
    await assertOwner();
    const email = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Enter a valid email." };
    await auth.api.changeEmail({
      body: { newEmail: email, callbackURL: settingsHref("profile") },
      headers: await headers(),
    });
    await logSettingsChange(["email (verification sent)"]);
    return { ok: true };
  });
}

export async function saveSmtp(input: SmtpInput): Promise<ActionResult> {
  return run(async () => {
    // Not an account change: the dev bypass may save it too (QA SET-4). The test mail goes to the
    // signed-in owner, else the owner on file, else the sender address itself.
    const s = await assertOwnerOrDevBypass();
    const to = s?.user.email ?? (await getOwner())?.email ?? input.from?.trim() ?? "";
    if (!to) return { ok: false, error: "Enter a sender address first; the test email goes there." };
    const r = await testAndSaveSmtp(input, to);
    if (r.ok) await logSettingsChange(["email delivery"]);
    return r;
  });
}

export async function saveAnthropic(key: string): Promise<ActionResult> {
  return run(async () => {
    await assertOwnerOrDevBypass();
    const r = await saveAnthropicKey(key);
    if (r.ok && key.trim()) await logSettingsChange(["Anthropic API key"]);
    return r;
  });
}

const SECURITY_EVENTS = new Set(["password", "two-factor", "passkey", "sessions"]);

export async function logSecurityChange(what: "password" | "two-factor" | "passkey" | "sessions") {
  await assertOwner();
  if (SECURITY_EVENTS.has(what)) await logSettingsChange([what]);
}

/** Revokes every session, including this one (VITA-93 "Sign out everywhere"). */
export async function signOutEverywhere(): Promise<ActionResult> {
  return run(async () => {
    const s = await assertOwner();
    await db.delete(sessionTable).where(eq(sessionTable.userId, s.user.id));
    await logSettingsChange(["signed out everywhere"]);
    return { ok: true };
  });
}

export async function revokeSession(id: string): Promise<ActionResult> {
  return run(async () => {
    const s = await assertOwner();
    const [row] = await db.select().from(sessionTable).where(eq(sessionTable.id, id));
    if (!row || row.userId !== s.user.id) return { ok: false, error: "Session not found." };
    await db.delete(sessionTable).where(eq(sessionTable.id, id));
    await logSettingsChange(["signed out a session"]);
    revalidatePath("/", "layout"); // the settings modal can be open over any page
    return { ok: true };
  });
}
