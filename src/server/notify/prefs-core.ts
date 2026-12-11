// Pure notification prefs (unit-tested; no database): types, defaults, cleanup of old saved values.
import { parseHHMM } from "@/server/reminders/lib/time";

export type Channel = "mail" | "whatsapp" | "telegram";
export type ChannelChoice = Channel | "off";
export const CHANNELS: Channel[] = ["mail", "whatsapp", "telegram"];
export const CHANNEL_LABEL: Record<Channel, string> = { mail: "Mail", whatsapp: "WhatsApp", telegram: "Telegram" };

/**
 * What can be sent. The order is the order in Settings › Notifications. Removed in Dec 2026:
 * due_soon, overdue, project_at_risk, task_by_claude (old saved keys are ignored, see getPrefs).
 */
export const NOTIFY_TYPES = [
  { id: "reminder", label: "Reminders" },
  { id: "urgent_news", label: "Urgent news" },
  { id: "digest", label: "Morning digest" },
] as const;
export type NotifyType = (typeof NOTIFY_TYPES)[number]["id"];
const TYPE_IDS: readonly string[] = NOTIFY_TYPES.map((t) => t.id);
const CHOICES: readonly string[] = ["mail", "whatsapp", "telegram", "off"];

/** Settings keys that only the removed types used (deleted once by the worker). */
export const DEAD_SETTING_KEYS = ["notify.atRiskSeen", "notify.claudeTaskWatermark"] as const;

export type NotifyPrefs = {
  /** Channel per notification type ("off" = not sent at all). Stored as `matrix` for old installs. */
  matrix: Record<NotifyType, ChannelChoice>;
  /** Channel switches; a channel that is off is never used (sends fall back to mail). */
  enabled: Record<Channel, boolean>;
  digestTime: string;
  quietStart: string;
  quietEnd: string;
  shortContent: boolean;
};

export const DEFAULT_PREFS: NotifyPrefs = {
  matrix: { reminder: "mail", urgent_news: "off", digest: "mail" },
  enabled: { mail: true, whatsapp: true, telegram: true },
  digestTime: "07:30",
  quietStart: "22:00",
  quietEnd: "07:00",
  shortContent: true,
};

/** Keeps only known types with a valid channel, so old saved keys (due_soon, …) never break anything. */
function cleanMatrix(m: unknown): Partial<Record<NotifyType, ChannelChoice>> {
  if (!m || typeof m !== "object") return {};
  return Object.fromEntries(
    Object.entries(m as Record<string, unknown>).filter(([k, v]) => TYPE_IDS.includes(k) && typeof v === "string" && CHOICES.includes(v)),
  ) as Partial<Record<NotifyType, ChannelChoice>>;
}

/** Saved prefs with defaults; unknown fields (e.g. the old `leadMinutes`) are dropped. */
export function normalizePrefs(p: Partial<NotifyPrefs> | null | undefined): NotifyPrefs {
  const src = p ?? {};
  const pick = <K extends "digestTime" | "quietStart" | "quietEnd">(k: K) => (typeof src[k] === "string" && parseHHMM(src[k]) ? src[k] : DEFAULT_PREFS[k]);
  return {
    matrix: { ...DEFAULT_PREFS.matrix, ...cleanMatrix(src.matrix) },
    enabled: { ...DEFAULT_PREFS.enabled, ...(src.enabled ?? {}) },
    digestTime: pick("digestTime"),
    quietStart: pick("quietStart"),
    quietEnd: pick("quietEnd"),
    shortContent: typeof src.shortContent === "boolean" ? src.shortContent : DEFAULT_PREFS.shortContent,
  };
}

/** Validates a partial update. Throws with a readable message on bad input. Pure (unit-tested). */
export function mergePrefs(cur: NotifyPrefs, patch: Partial<NotifyPrefs>): NotifyPrefs {
  for (const [k, v] of Object.entries(patch.matrix ?? {})) {
    if (!TYPE_IDS.includes(k)) throw new Error(`Unknown notification type "${k}". Known: ${TYPE_IDS.join(", ")}.`);
    if (!CHOICES.includes(v as string)) throw new Error(`Bad channel "${v}" for ${k}. Use mail, whatsapp, telegram or off.`);
  }
  for (const t of ["digestTime", "quietStart", "quietEnd"] as const)
    if (patch[t] !== undefined && !parseHHMM(patch[t])) throw new Error(`${t} must be HH:MM`);
  return {
    matrix: { ...cur.matrix, ...(patch.matrix ?? {}) },
    enabled: { ...cur.enabled, ...(patch.enabled ?? {}) },
    digestTime: patch.digestTime ?? cur.digestTime,
    quietStart: patch.quietStart ?? cur.quietStart,
    quietEnd: patch.quietEnd ?? cur.quietEnd,
    shortContent: patch.shortContent ?? cur.shortContent,
  };
}

