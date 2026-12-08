import "server-only";
// Non-secret profile settings (VITA-112 get/update_settings) and env status (list_env).
// Keys are shared with the Settings › Profile section (Auth & Setup milestone).
import { db } from "@/db";
import { activity } from "@/db/schema";
import { getSetting, hasSetting, setSetting, SECRET_SETTING_KEYS } from "@/lib/settings";
import { isSecretEnvName } from "@/mcp/guardrails";
import { DEFAULT_TZ, isValidTimeZone } from "./time";

export type Actor = "user" | "claude_mcp" | "system";

export const PROFILE_FIELDS = {
  name: { key: "profile.name", label: "name", fallback: "" },
  email: { key: "profile.email", label: "email for digests", fallback: "" },
  timezone: { key: "profile.timezone", label: "time zone", fallback: DEFAULT_TZ },
  language: { key: "profile.language", label: "language", fallback: "en" },
  dateFormat: { key: "profile.dateFormat", label: "date format", fallback: "DD.MM.YYYY" },
  weekStart: { key: "profile.weekStart", label: "week start", fallback: "monday" },
} as const;
export type ProfileField = keyof typeof PROFILE_FIELDS;
export type Profile = Record<ProfileField, string>;

export const LANGUAGES = ["en", "de"] as const;
export const DATE_FORMATS = ["DD.MM.YYYY", "YYYY-MM-DD", "MM/DD/YYYY", "D MMM YYYY"] as const;
export const WEEK_STARTS = ["monday", "sunday"] as const;

export async function getProfile(): Promise<Profile> {
  const out = {} as Profile;
  for (const [f, d] of Object.entries(PROFILE_FIELDS)) out[f as ProfileField] = await getSetting<string>(d.key, d.fallback);
  return out;
}

export async function getTimeZone(): Promise<string> {
  const tz = await getSetting<string>(PROFILE_FIELDS.timezone.key, DEFAULT_TZ);
  return isValidTimeZone(tz) ? tz : DEFAULT_TZ;
}

export function validateProfilePatch(patch: Partial<Profile>): string | null {
  if (patch.timezone !== undefined && !isValidTimeZone(patch.timezone))
    return `Unknown time zone "${patch.timezone}". Use an IANA name like Europe/Berlin.`;
  if (patch.language !== undefined && !(LANGUAGES as readonly string[]).includes(patch.language))
    return `language must be one of ${LANGUAGES.join(", ")}.`;
  if (patch.dateFormat !== undefined && !(DATE_FORMATS as readonly string[]).includes(patch.dateFormat))
    return `dateFormat must be one of ${DATE_FORMATS.join(", ")}.`;
  if (patch.weekStart !== undefined && !(WEEK_STARTS as readonly string[]).includes(patch.weekStart))
    return `weekStart must be monday or sunday.`;
  if (patch.email !== undefined && patch.email !== "" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(patch.email))
    return "email is not a valid address.";
  return null;
}

/** Saves changed fields and writes one activity entry (without values for anything sensitive). */
export async function updateProfile(patch: Partial<Profile>, actor: Actor): Promise<{ changed: string[]; error?: string }> {
  const err = validateProfilePatch(patch);
  if (err) return { changed: [], error: err };
  const cur = await getProfile();
  const changed: string[] = [];
  for (const [f, v] of Object.entries(patch) as [ProfileField, string | undefined][]) {
    if (v === undefined || !(f in PROFILE_FIELDS) || cur[f] === v) continue;
    await setSetting(PROFILE_FIELDS[f].key, f === "name" ? v.trim() : v);
    changed.push(PROFILE_FIELDS[f].label);
  }
  if (changed.length) await logSettingsChange(changed, actor);
  return { changed };
}

export async function logSettingsChange(labels: string[], actor: Actor) {
  try {
    await db.insert(activity).values({ text: `Settings changed: ${labels.join(", ")}`, actor });
  } catch {}
}

/** Secret settings shown only as set / not set. */
export const SECRET_LABELS: Record<string, string> = {
  "anthropic.apiKey": "Anthropic API key",
  "smtp.password": "SMTP password",
  "smtp.resendKey": "Resend API key",
  "elevenlabs.apiKey": "ElevenLabs API key",
  "telegram.botToken": "Telegram bot token",
  "callmebot.apiKey": "CallMeBot API key",
};

export async function secretStatuses(): Promise<{ name: string; status: "set" | "not set" }[]> {
  const out: { name: string; status: "set" | "not set" }[] = [];
  for (const k of SECRET_SETTING_KEYS) out.push({ name: SECRET_LABELS[k] ?? k, status: (await hasSetting(k)) ? "set" : "not set" });
  const { hasActiveMcpToken } = await import("./mcp");
  out.push({ name: "MCP token", status: (await hasActiveMcpToken()) ? "set" : "not set" });
  return out;
}

const KNOWN_ENV = [
  "APP_URL",
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "ENCRYPTION_KEY",
  "S3_ENDPOINT",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "S3_BUCKET",
  "DEV_AUTH_BYPASS",
  "NODE_ENV",
];

/** Names and set / not set of the app's env variables. Never values. */
export function listEnv(): { name: string; status: "set" | "not set"; kind: "secret" | "config" }[] {
  const names = new Set([...KNOWN_ENV, ...Object.keys(process.env).filter((n) => n.startsWith("SERVICE_"))]);
  return [...names].sort().map((name) => ({
    name,
    status: process.env[name] ? "set" : "not set",
    kind: isSecretEnvName(name) ? "secret" : "config",
  }));
}
