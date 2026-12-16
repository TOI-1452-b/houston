// Hermes connection settings (VITA-154). Keys are stored encrypted via setSetting and leave this
// file only as a target for hermes.ts (Authorization header) or as a mask for the settings page.
import { and, eq, like } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { getSetting, setSetting } from "@/lib/settings";
import { DEFAULT_BASE_URL, isValidProfileName, type HermesTarget } from "./hermes";
import type { ConnectionTest } from "./connection";

export type { ConnectionTest };

const K = {
  enabled: "hermes.enabled",
  baseUrl: "hermes.baseUrl",
  apiKey: "hermes.apiKey",
  lastTest: "hermes.lastTest",
  profilePrefix: "hermes.profileApiKey.",
  /** Plain text (not secret): the user's routing label for a profile, used when Hermes gives none. */
  descriptionPrefix: "hermes.profileDescription.",
} as const;

export type HermesConfig = {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  /** profile → its own API_SERVER_KEY (for `/p/<profile>/` routes). */
  profileKeys: Record<string, string>;
  /** profile → the user's own description (Settings › Hermes agents), the fallback routing label. */
  profileDescriptions: Record<string, string>;
};

/** What the settings page may see: never a key, only masks. */
export type HermesPublic = {
  enabled: boolean;
  baseUrl: string;
  keyMask: string | null;
  profileKeys: { profile: string; mask: string; description: string }[];
  lastTest: ConnectionTest | null;
};

export function maskKey(v: string | null | undefined): string | null {
  if (!v) return null;
  return v.length >= 16 ? `${"•".repeat(12)}${v.slice(-4)}` : "•".repeat(12);
}

export async function getHermesConfig(): Promise<HermesConfig> {
  const [enabled, baseUrl, apiKey, rows, descRows] = await Promise.all([
    getSetting<boolean>(K.enabled, false),
    getSetting<string>(K.baseUrl, DEFAULT_BASE_URL),
    getSetting<string>(K.apiKey, ""),
    db.select().from(settings).where(like(settings.key, `${K.profilePrefix}%`)),
    db.select().from(settings).where(like(settings.key, `${K.descriptionPrefix}%`)),
  ]);
  const profileKeys: Record<string, string> = {};
  for (const r of rows) {
    try {
      profileKeys[r.key.slice(K.profilePrefix.length)] = decrypt(String(r.value));
    } catch {}
  }
  const profileDescriptions: Record<string, string> = {};
  for (const r of descRows) if (typeof r.value === "string" && r.value.trim()) profileDescriptions[r.key.slice(K.descriptionPrefix.length)] = r.value;
  return { enabled: !!enabled, baseUrl: baseUrl || DEFAULT_BASE_URL, apiKey: apiKey || "", profileKeys, profileDescriptions };
}

export async function getHermesPublic(): Promise<HermesPublic> {
  const [c, lastTest] = await Promise.all([getHermesConfig(), getSetting<ConnectionTest | null>(K.lastTest, null)]);
  return {
    enabled: c.enabled,
    baseUrl: c.baseUrl,
    keyMask: maskKey(c.apiKey),
    profileKeys: Object.entries(c.profileKeys)
      .map(([profile, key]) => ({ profile, mask: maskKey(key)!, description: c.profileDescriptions[profile] ?? "" }))
      .sort((a, b) => a.profile.localeCompare(b.profile)),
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
