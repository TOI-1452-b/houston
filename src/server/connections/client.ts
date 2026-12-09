// The install's own Google / Microsoft app registration (VITA-153), stored in settings.
// Secrets are encrypted (SECRET_SETTING_KEYS) and never returned; the UI only learns "set / not set".
import { getSetting, setSetting } from "@/lib/settings";
import { appUrl } from "@/server/auth/url";
import type { AppClient, ConnectProvider } from "./providers";

export const CLIENT_KEYS = {
  google: { id: "google.clientId", secret: "google.clientSecret" },
  microsoft: { id: "microsoft.clientId", secret: "microsoft.clientSecret", tenant: "microsoft.tenant", expires: "microsoft.secretExpiresAt" },
} as const;

/** Older installs saved the mail client under mail.<provider>.* (VITA-127); read it as a fallback. */
const LEGACY = { google: "mail.google", microsoft: "mail.microsoft" } as const;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

async function first(keys: string[]): Promise<string | null> {
  for (const k of keys) {
    const v = str(await getSetting<unknown>(k, null));
    if (v) return v;
  }
  return null;
}

export function redirectUriFor(provider: ConnectProvider): string {
  return `${appUrl()}/api/connect/${provider}/callback`;
}

export async function getAppClient(provider: ConnectProvider): Promise<AppClient | null> {
  const clientId = await first([CLIENT_KEYS[provider].id, `${LEGACY[provider]}.clientId`]);
  const clientSecret = await first([CLIENT_KEYS[provider].secret, `${LEGACY[provider]}.clientSecret`]);
  if (!clientId || !clientSecret) return null;
  const tenant = provider === "microsoft" ? ((await first([CLIENT_KEYS.microsoft.tenant, "mail.microsoft.tenant"])) ?? "common") : "";
  return { clientId, clientSecret, tenant };
}

export type ClientStatus = {
  provider: ConnectProvider;
  configured: boolean;
  clientId: string | null;
  hasSecret: boolean;
  redirectUri: string;
  /** Microsoft: ISO date the client secret expires (from the user). */
  secretExpiresAt: string | null;
  /** Days until the secret expires; negative = expired. */
  secretDaysLeft: number | null;
};

export async function clientStatus(provider: ConnectProvider, now = new Date()): Promise<ClientStatus> {
  const clientId = await first([CLIENT_KEYS[provider].id, `${LEGACY[provider]}.clientId`]);
  const hasSecret = !!(await first([CLIENT_KEYS[provider].secret, `${LEGACY[provider]}.clientSecret`]));
  const secretExpiresAt = provider === "microsoft" ? str(await getSetting<unknown>(CLIENT_KEYS.microsoft.expires, null)) : null;
  return {
    provider,
    configured: !!clientId && hasSecret,
    clientId,
    hasSecret,
    redirectUri: redirectUriFor(provider),
    secretExpiresAt,
    secretDaysLeft: secretExpiresAt ? daysUntil(secretExpiresAt, now) : null,
  };
}

export function daysUntil(isoDate: string, now = new Date()): number | null {
  const t = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((t - today) / 86_400_000);
}

/** Save the app registration. An empty secret keeps the stored one. */
export async function saveAppClient(
  provider: ConnectProvider,
  input: { clientId: string; clientSecret?: string; secretExpiresAt?: string | null },
): Promise<void> {
  const clientId = input.clientId.trim();
  if (!clientId) throw new Error("Paste the client ID.");
  const secret = input.clientSecret?.trim();
  const status = await clientStatus(provider);
  if (!secret && !status.hasSecret) throw new Error("Paste the client secret.");
  await setSetting(CLIENT_KEYS[provider].id, clientId);
  if (secret) await setSetting(CLIENT_KEYS[provider].secret, secret);
  if (provider === "microsoft" && input.secretExpiresAt !== undefined) {
    const d = input.secretExpiresAt?.trim() || null;
    if (d && Number.isNaN(Date.parse(d))) throw new Error("Enter the expiry date as shown in Entra, e.g. 2027-06-30.");
    await setSetting(CLIENT_KEYS.microsoft.expires, d ? d.slice(0, 10) : null);
  }
}
