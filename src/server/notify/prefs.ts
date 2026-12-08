// Notification preferences and channel setup state (VITA-117/137).
// Non-secret prefs live in settings `notify.prefs`; secrets via setSetting (encrypted).
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/schema";
import { getSetting, hasSetting, setSetting } from "@/lib/settings";
import { isValidTimeZone, parseHHMM } from "@/server/reminders/lib/time";

export type Channel = "mail" | "whatsapp" | "telegram";
export type ChannelChoice = Channel | "off";
export const CHANNELS: Channel[] = ["mail", "whatsapp", "telegram"];
export const CHANNEL_LABEL: Record<Channel, string> = { mail: "Mail", whatsapp: "WhatsApp", telegram: "Telegram" };

export const NOTIFY_TYPES = [
  { id: "digest", label: "Morning digest" },
  { id: "due_soon", label: "Due soon" },
  { id: "overdue", label: "Overdue" },
  { id: "project_at_risk", label: "Project at risk" },
  { id: "task_by_claude", label: "Task added by Claude" },
  { id: "urgent_news", label: "Urgent news" },
  { id: "reminder", label: "Reminders (default)" },
] as const;
export type NotifyType = (typeof NOTIFY_TYPES)[number]["id"];

export type NotifyPrefs = {
  matrix: Record<NotifyType, ChannelChoice>;
  /** Channel switches; a channel that is off is never used (sends fall back to mail). */
  enabled: Record<Channel, boolean>;
  digestTime: string;
  leadMinutes: number;
  quietStart: string;
  quietEnd: string;
  shortContent: boolean;
};

export const DEFAULT_PREFS: NotifyPrefs = {
  matrix: {
    digest: "mail",
    due_soon: "mail",
    overdue: "mail",
    project_at_risk: "mail",
    task_by_claude: "off",
    urgent_news: "off",
    reminder: "mail",
  },
  enabled: { mail: true, whatsapp: true, telegram: true },
  digestTime: "07:30",
  leadMinutes: 60,
  quietStart: "22:00",
  quietEnd: "07:00",
  shortContent: true,
};

export async function getPrefs(): Promise<NotifyPrefs> {
  const p = await getSetting<Partial<NotifyPrefs> | null>("notify.prefs", null);
  return {
    ...DEFAULT_PREFS,
    ...(p ?? {}),
    matrix: { ...DEFAULT_PREFS.matrix, ...(p?.matrix ?? {}) },
    enabled: { ...DEFAULT_PREFS.enabled, ...(p?.enabled ?? {}) },
  };
}

/** Validates and merges a partial update. Throws with a readable message on bad input. */
export async function updatePrefs(patch: Partial<NotifyPrefs>): Promise<NotifyPrefs> {
  const cur = await getPrefs();
  const next: NotifyPrefs = {
    ...cur,
    ...patch,
    matrix: { ...cur.matrix, ...(patch.matrix ?? {}) },
    enabled: { ...cur.enabled, ...(patch.enabled ?? {}) },
  };
  for (const t of ["digestTime", "quietStart", "quietEnd"] as const)
    if (!parseHHMM(next[t])) throw new Error(`${t} must be HH:MM`);
  if (!Number.isFinite(next.leadMinutes) || next.leadMinutes < 1 || next.leadMinutes > 1440)
    throw new Error("leadMinutes must be 1..1440");
  for (const [k, v] of Object.entries(next.matrix)) {
    if (!NOTIFY_TYPES.some((t) => t.id === k)) throw new Error(`Unknown notification type ${k}`);
    if (!["mail", "whatsapp", "telegram", "off"].includes(v)) throw new Error(`Bad channel ${v} for ${k}`);
  }
  await setSetting("notify.prefs", next);
  return next;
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
