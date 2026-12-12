"use server";
// Server actions for Settings › Notifications. Secrets are write-only: they are stored
// encrypted via setSetting and never sent back to the browser.
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import { getSetting, setSetting } from "@/lib/settings";
import { normalizePhone } from "./senders";
import { sendNow } from "./queue";
import { clearChannelError, getPrefs, getTimeZone, NOTIFY_TYPES, updatePrefs, type Channel, type NotifyPrefs, type NotifyType } from "./prefs";
import { digestFor } from "./scheduled";
import { sampleFor } from "./samples";
import { saveBotToken, startLinking, unlinkChat } from "./telegram";
import { logSettingsChange } from "@/server/auth/keys";
import { settingsHref } from "@/lib/settings-sections";

type Result<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    const data = await fn();
    revalidatePath("/", "layout"); // the settings modal can be open over any page
    revalidatePath("/reminders", "layout");
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function savePrefsAction(patch: Partial<NotifyPrefs>) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await updatePrefs(patch);
    // One activity entry per save (VITA-113), field names only.
    await logSettingsChange(Object.keys(patch).map((k) => `notifications ${k}`));
  });
}

export async function saveWhatsAppAction(phone: string, apiKey: string) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const p = phone.trim();
    if (p && !/^\+?[\d\s()\-/]{7,20}$/.test(p)) throw new Error("Phone must be in international format, e.g. +49 151 2345678.");
    await setSetting("whatsapp.phone", p ? normalizePhone(p) : null);
    if (apiKey.trim()) await setSetting("callmebot.apiKey", apiKey.trim());
    await clearChannelError("whatsapp");
    await logSettingsChange([apiKey.trim() ? "WhatsApp number and CallMeBot key" : "WhatsApp number"]);
  });
}

export async function saveMailRecipientAction(email: string) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const e = email.trim();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("That is not an email address.");
    await setSetting("notify.email", e || null);
    await logSettingsChange(["notification email"]);
  });
}

export async function saveTelegramTokenAction(token: string) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await saveBotToken(token);
    await clearChannelError("telegram");
    await logSettingsChange(["Telegram bot token"]);
    return r;
  });
}

export async function linkTelegramAction() {
  await assertOwnerOrDevBypass();
  return run(() => startLinking());
}

export async function unlinkTelegramAction() {
  await assertOwnerOrDevBypass();
  return run(() => unlinkChat());
}

export async function telegramLinkStatus(): Promise<{ linked: boolean; label: string | null }> {
  await assertOwnerOrDevBypass();
  const [id, label] = await Promise.all([getSetting<string | null>("telegram.chatId", null), getSetting<string | null>("telegram.chatLabel", null)]);
  return { linked: !!id, label };
}

export async function sendTestAction(channel: Channel) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await sendNow(channel, {
      type: "test",
      title: "Test from your Command Center",
      body: "If you can read this, notifications work.",
      link: settingsHref("notifications"),
    });
  });
}

/** Sends what one row of "What to send where" looks like, on that row's channel, right now. */
export async function sendSampleAction(type: NotifyType) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    if (!NOTIFY_TYPES.some((t) => t.id === type)) throw new Error("Unknown notification type.");
    const channel = (await getPrefs()).matrix[type];
    if (channel === "off") throw new Error("This one is off. Pick a channel first.");
    const digest = type === "digest" ? await digestFor(new Date(), await getTimeZone()) : null;
    await sendNow(channel, { type, ...sampleFor(type, digest) });
    return { channel };
  });
}
