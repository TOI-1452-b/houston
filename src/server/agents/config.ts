// Hermes connection settings and the static agent registry (VITA-154, dispatch v2). Keys are stored
// encrypted via setSetting and leave this file only as a target for hermes.ts (Authorization header)
// or as a mask for the settings page. They are never logged and never returned by MCP.
//
// Hermes v1.0.4 has no endpoint that lists agents, so the registry is static: "default" plus every
// agent with a key. Settings › Hermes agents is the primary source; environment variables fill gaps:
//   HERMES_API_URL                 base URL when Settings has none
//   HERMES_KEY_DEFAULT             the default agent's key when Settings has none (alias HERMES_API_KEY)
//   HERMES_KEY_<AGENT>             an agent's key: name upper-cased, "-" and "." → "_"
//                                  (HERMES_KEY_DEEPTECH_OUTREACH → "deeptech-outreach")
//   HERMES_RUN_STALE_MINUTES       stale threshold when Settings has none (default 60)
import { and, eq, like } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { getSetting, setSetting } from "@/lib/settings";
import { DEFAULT_BASE_URL, isValidProfileName, normalizeBaseUrl, type HermesTarget } from "./hermes";
import type { ConnectionTest } from "./connection";

export type { ConnectionTest };

const K = {
  enabled: "hermes.enabled",
  baseUrl: "hermes.baseUrl",
  apiKey: "hermes.apiKey",
  lastTest: "hermes.lastTest",
  profilePrefix: "hermes.profileApiKey.",
  staleMinutes: "hermes.staleMinutes",
  /** Plain text (not secret): the user's routing label for a profile, used when Hermes gives none. */
  descriptionPrefix: "hermes.profileDescription.",
} as const;

export type KeySource = "settings" | "env";

export type HermesConfig = {
  enabled: boolean;
  baseUrl: string;
  baseUrlSource: "settings" | "env" | "default";
  apiKey: string;
  apiKeySource: KeySource | null;
  /** profile → its own API_SERVER_KEY (for `/p/<profile>/` routes). Settings first, env fills gaps. */
  profileKeys: Record<string, string>;
  keySources: Record<string, KeySource>;
  /** A run still going after this many minutes notifies the user once (it is never auto-stopped). */
  staleMinutes: number;
  /** profile → the user's own description (Settings › Hermes agents), the fallback routing label. */
  profileDescriptions: Record<string, string>;
};

/** What the settings page may see: never a key, only masks. */
export type HermesPublic = {
  enabled: boolean;
  baseUrl: string;
  baseUrlSource: HermesConfig["baseUrlSource"];
  keyMask: string | null;
  keySource: KeySource | null;
  profileKeys: { profile: string; mask: string; description: string; source: KeySource }[];
  staleMinutes: number;
  lastTest: ConnectionTest | null;
};

export function maskKey(v: string | null | undefined): string | null {
  if (!v) return null;
  return v.length >= 16 ? `${"•".repeat(12)}${v.slice(-4)}` : "•".repeat(12);
}

/** `HERMES_KEY_<AGENT>`: agent name upper-cased, "-" and "." → "_". */
export const envKeyName = (agent: string) => `HERMES_KEY_${agent.toUpperCase().replace(/[-.]/g, "_")}`;

/** Agents that only exist as `HERMES_KEY_<AGENT>` env vars (name lower-cased, "_" → "-"). */
export function envAgentKeys(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    const m = /^HERMES_KEY_([A-Z0-9_]+)$/.exec(k);
    if (!m || !v?.trim() || m[1] === "DEFAULT") continue;
    const name = m[1].toLowerCase().replace(/_/g, "-");
    if (isValidProfileName(name)) out[name] = v.trim();
  }
  return out;
}

export async function getHermesConfig(): Promise<HermesConfig> {
  const [enabled, storedUrl, storedKey, rows, descRows, stale] = await Promise.all([
    getSetting<boolean>(K.enabled, false),
    getSetting<string | null>(K.baseUrl, null),
    getSetting<string>(K.apiKey, ""),
    db.select().from(settings).where(like(settings.key, `${K.profilePrefix}%`)),
    db.select().from(settings).where(like(settings.key, `${K.descriptionPrefix}%`)),
    getSetting<number | null>(K.staleMinutes, null),
  ]);
  const env = process.env;
  const profileKeys: Record<string, string> = {};
  const keySources: Record<string, KeySource> = {};
  for (const r of rows) {
    try {
      const name = r.key.slice(K.profilePrefix.length);
      profileKeys[name] = decrypt(String(r.value));
      keySources[name] = "settings";
    } catch {}
  }
  for (const [name, key] of Object.entries(envAgentKeys(env))) {
    if (profileKeys[name]) continue;
    profileKeys[name] = key;
    keySources[name] = "env";
  }
  const profileDescriptions: Record<string, string> = {};
  for (const r of descRows) if (typeof r.value === "string" && r.value.trim()) profileDescriptions[r.key.slice(K.descriptionPrefix.length)] = r.value;
  const envUrl = env.HERMES_API_URL?.trim();
  const envKey = (env.HERMES_KEY_DEFAULT || env.HERMES_API_KEY || "").trim();
  const envStale = Number(env.HERMES_RUN_STALE_MINUTES);
  return {
    enabled: !!enabled,
    baseUrl: storedUrl || (envUrl ? safeUrl(envUrl) : null) || DEFAULT_BASE_URL,
    baseUrlSource: storedUrl ? "settings" : envUrl ? "env" : "default",
    apiKey: storedKey || envKey,
    apiKeySource: storedKey ? "settings" : envKey ? "env" : null,
    profileKeys,
    keySources,
    profileDescriptions,
    staleMinutes: typeof stale === "number" && stale > 0 ? stale : envStale > 0 ? envStale : DEFAULT_STALE_MINUTES,
  };
}

export const DEFAULT_STALE_MINUTES = 60;

function safeUrl(v: string): string | null {
  try {
    return normalizeBaseUrl(v);
  } catch {
    return null;
  }
}

export type RegistryEntry = { name: string; isDefault: boolean; hasKey: boolean; source: KeySource | null; description: string | null };

/**
 * The static agent registry: "default" (always) plus every agent with a key in Settings or env.
 * No Hermes call; availability is checked separately (connection.ts › probeAgents).
 */
export function agentRegistry(c: HermesConfig): RegistryEntry[] {
  const named = Object.keys(c.profileKeys)
    .filter((n) => n !== "default")
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, isDefault: false, hasKey: true, source: c.keySources[name] ?? null, description: c.profileDescriptions[name] ?? null }));
  return [
    { name: "default", isDefault: true, hasKey: !!c.apiKey, source: c.apiKeySource, description: c.profileDescriptions.default ?? null },
    ...named,
  ];
}

export async function getHermesPublic(): Promise<HermesPublic> {
  const [c, lastTest] = await Promise.all([getHermesConfig(), getSetting<ConnectionTest | null>(K.lastTest, null)]);
  return {
    enabled: c.enabled,
    baseUrl: c.baseUrl,
    baseUrlSource: c.baseUrlSource,
    keyMask: maskKey(c.apiKey),
    keySource: c.apiKeySource,
    profileKeys: Object.entries(c.profileKeys)
      .map(([profile, key]) => ({ profile, mask: maskKey(key)!, description: c.profileDescriptions[profile] ?? "", source: c.keySources[profile] ?? "settings" }))
      .sort((a, b) => a.profile.localeCompare(b.profile)),
    staleMinutes: c.staleMinutes,
    lastTest,
  };
}

/** Target for a call: the named profile uses its own key (the default key is rejected on `/p/<name>/`). */
export function targetFor(c: HermesConfig, profile?: string | null): HermesTarget & { missingKey: boolean } {
  const named = !!profile && profile !== "default";
  const key = named ? c.profileKeys[profile!] : c.apiKey;
  return { baseUrl: c.baseUrl, key: key || undefined, profile: named ? profile : null, missingKey: !key };
}

export async function saveBaseUrl(url: string) {
  await setSetting(K.baseUrl, url);
}
export async function saveEnabled(on: boolean) {
  await setSetting(K.enabled, on);
}
/** Empty string = keep the stored key. */
export async function saveApiKey(key: string) {
  if (key.trim()) await setSetting(K.apiKey, key.trim());
}
export async function clearApiKey() {
  await db.delete(settings).where(eq(settings.key, K.apiKey));
}
/** Minutes after which a still-running run notifies the user once. null = back to env / default. */
export async function saveStaleMinutes(minutes: number | null) {
  if (minutes == null) return db.delete(settings).where(eq(settings.key, K.staleMinutes));
  if (!Number.isFinite(minutes) || minutes < 5 || minutes > 24 * 60) throw new Error("Use 5 to 1440 minutes.");
  await setSetting(K.staleMinutes, Math.round(minutes));
}
export async function saveLastTest(t: ConnectionTest) {
  await setSetting(K.lastTest, t);
}

export async function saveProfileKey(profile: string, key: string) {
  if (!isValidProfileName(profile) || profile === "default") throw new Error("Use the profile's name, e.g. linkedin-sourcer.");
  if (!key.trim()) throw new Error("Paste the profile's API_SERVER_KEY.");
  await setSetting(`${K.profilePrefix}${profile}`, key.trim());
}

export async function removeProfileKey(profile: string) {
  await db.delete(settings).where(and(eq(settings.key, `${K.profilePrefix}${profile}`)));
  await db.delete(settings).where(eq(settings.key, `${K.descriptionPrefix}${profile}`));
}

/** The user's routing label for a profile (shown when Hermes reports none). Empty clears it. */
export async function saveProfileDescription(profile: string, description: string) {
  if (!isValidProfileName(profile) || profile === "default") throw new Error("Use the profile's name, e.g. linkedin-sourcer.");
  const d = description.trim().replace(/\s+/g, " ").slice(0, 300);
  if (d) await setSetting(`${K.descriptionPrefix}${profile}`, d);
  else await db.delete(settings).where(eq(settings.key, `${K.descriptionPrefix}${profile}`));
}
