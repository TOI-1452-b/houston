import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { decrypt, encrypt } from "./crypto";

/**
 * Typed key/value settings stored in Postgres.
 * Secret keys are encrypted at rest and must never be returned through MCP
 * (see SECRET_SETTING_KEYS and src/mcp/guardrails.ts).
 */
export const SECRET_SETTING_KEYS = new Set([
  "anthropic.apiKey",
  "smtp.password",
  "smtp.resendKey",
  "openai.apiKey",
  "telegram.botToken",
  "callmebot.apiKey",
  // Mail (VITA-126/127): OAuth client secrets. Account credentials live encrypted in mail_accounts.
  "mail.google.clientSecret",
  "mail.microsoft.clientSecret",
  "mail.graph.clientState",
  // Connections (VITA-153): the install's own Google / Microsoft app registration.
  "google.clientSecret",
  "microsoft.clientSecret",
  // Agents (VITA-154): Hermes API_SERVER_KEY; per-profile keys use the prefix below.
  "hermes.apiKey",
]);

/** Per-profile Hermes keys (`hermes.profileApiKey.<profile>`, VITA-154 Risk 3) are secret too. */
export const SECRET_SETTING_PREFIXES = ["hermes.profileApiKey."];

export const isEncryptedSettingKey = (k: string) =>
  SECRET_SETTING_KEYS.has(k) || SECRET_SETTING_PREFIXES.some((p) => k.startsWith(p));

export async function getSetting<T = unknown>(k: string, fallback?: T): Promise<T> {
  const [row] = await db.select().from(settings).where(eq(settings.key, k));
  if (!row) return fallback as T;
  if (row.secret) return decrypt(row.value as string) as T;
  return row.value as T;
}

export async function setSetting(k: string, value: unknown): Promise<void> {
  const secret = isEncryptedSettingKey(k);
  const stored = secret ? encrypt(String(value)) : value;
  await db
    .insert(settings)
    .values({ key: k, value: stored as never, secret })
    .onConflictDoUpdate({ target: settings.key, set: { value: stored as never, secret, updatedAt: new Date() } });
}

export async function hasSetting(k: string): Promise<boolean> {
  const [row] = await db.select({ k: settings.key }).from(settings).where(eq(settings.key, k));
  return !!row;
}
