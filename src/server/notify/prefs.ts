// Notification preferences and channel setup state (VITA-117/137).
// Non-secret prefs live in settings `notify.prefs`; secrets via setSetting (encrypted).
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { urgencySettings, user } from "@/db/schema";
import { getSetting, hasSetting, setSetting } from "@/lib/settings";
import { isValidTimeZone } from "@/server/reminders/lib/time";
import { CHANNEL_LABEL, mergePrefs, normalizePrefs, type Channel, type NotifyPrefs } from "./prefs-core";

export * from "./prefs-core";

export async function getPrefs(): Promise<NotifyPrefs> {
  return normalizePrefs(await getSetting<Partial<NotifyPrefs> | null>("notify.prefs", null));
}

/** Validates and merges a partial update; the stored value is rewritten without old keys. */
export async function updatePrefs(patch: Partial<NotifyPrefs>): Promise<NotifyPrefs> {
  const next = mergePrefs(await getPrefs(), patch);
  await setSetting("notify.prefs", next);
  return next;
}

/** Assistant › Urgency "Notify" mode (configured in Settings › News): push_90 | digest | off. */
export async function getNewsNotifyMode(): Promise<string> {
  try {
    const [s] = await db.select({ mode: urgencySettings.notifyMode }).from(urgencySettings).limit(1);
    return s?.mode ?? "push_90";
  } catch {
    return "push_90";
  }
}

export async function getTimeZone(): Promise<string> {
  const tz = await getSetting<string>("profile.timezone", "Europe/Berlin");
  return tz && isValidTimeZone(tz) ? tz : "Europe/Berlin";
}

/* ---- Channel setup ---- */

export type ChannelStatus = {
  configured: boolean;
  enabled: boolean;
  ready: boolean;
  detail: string;
};

export async function getRecipientEmail(): Promise<string | null> {
  const explicit = await getSetting<string | null>("notify.email", null);
  if (explicit) return explicit;
  const profile = await getSetting<string | null>("profile.email", null);
  if (profile) return profile;
  try {
    const [u] = await db.select({ email: user.email }).from(user).orderBy(asc(user.createdAt)).limit(1);
    return u?.email ?? null;
  } catch {
    return null;
  }
}

export function maskPhone(p: string | null): string {
  if (!p) return "";
  const d = p.replace(/\s/g, "");
  return d.length <= 6 ? "•••" : `${d.slice(0, 3)} ••• ${d.slice(-4)}`;
}

export async function getChannelStatus(): Promise<Record<Channel, ChannelStatus>> {
  const prefs = await getPrefs();
  const [smtpHost, resend, to, phone, hasKey, hasToken, chatId, chatLabel, bot] = await Promise.all([
    getSetting<string | null>("smtp.host", null),
    hasSetting("smtp.resendKey"),
    getRecipientEmail(),
    getSetting<string | null>("whatsapp.phone", null),
    hasSetting("callmebot.apiKey"),
    hasSetting("telegram.botToken"),
    getSetting<string | null>("telegram.chatId", null),
    getSetting<string | null>("telegram.chatLabel", null),
    getSetting<string | null>("telegram.botUsername", null),
  ]);
  const mailConf = !!(smtpHost || resend) && !!to;
  const waConf = !!phone && hasKey;
  const tgConf = hasToken && !!chatId;
  const mk = (configured: boolean, enabled: boolean, detail: string): ChannelStatus => ({
    configured,
    enabled,
    ready: configured && enabled,
    detail,
  });
  return {
    mail: mk(mailConf, prefs.enabled.mail, mailConf ? `${to} via ${smtpHost ?? "Resend"}` : "Set up SMTP in Settings › Email"),
    whatsapp: mk(
      waConf,
      prefs.enabled.whatsapp,
      waConf ? `CallMeBot · ${maskPhone(phone)} · free, personal use` : "Add your number and CallMeBot key",
    ),
    telegram: mk(
      tgConf,
      prefs.enabled.telegram,
      tgConf
        ? `${bot ? `Your bot @${bot}` : "Your bot"} · chat ${chatLabel ?? chatId} · buttons: Done · Snooze · Tomorrow`
        : hasToken
          ? "Bot token saved, chat not linked yet"
          : "Add a bot token and link your chat",
    ),
  };
}

/** Clear message for channels that can't be used (MCP refuses with this). */
export function channelNotReadyMessage(c: Channel, s: ChannelStatus): string {
  if (!s.enabled) return `${CHANNEL_LABEL[c]} is turned off in Settings › Notifications.`;
  if (c === "telegram") return "Telegram is not linked yet, see Settings › Notifications.";
  if (c === "whatsapp") return "WhatsApp (CallMeBot) is not set up yet, see Settings › Notifications.";
  return "Mail is not set up yet (SMTP), see Settings › Email & API keys.";
}

export type ChannelError = { channel: Channel; message: string; at: string };

export async function recordChannelError(channel: Channel, message: string) {
  const list = await getSetting<ChannelError[]>("notify.errors", []);
  const next = [{ channel, message: message.slice(0, 300), at: new Date().toISOString() }, ...(list ?? []).filter((e) => e.channel !== channel)];
  await setSetting("notify.errors", next.slice(0, 3));
}

export async function clearChannelError(channel: Channel) {
  const list = await getSetting<ChannelError[]>("notify.errors", []);
  if (list?.some((e) => e.channel === channel))
    await setSetting(
      "notify.errors",
      list.filter((e) => e.channel !== channel),
    );
}
