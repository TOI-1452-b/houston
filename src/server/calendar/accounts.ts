// Calendar accounts: encrypted credentials, connector factory, connect flows.
// Credentials never leave this file in plain text and are never returned by MCP (VITA-107).
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { calendarAccounts, calendars } from "@/db/schema";
import { decrypt, encrypt, randomToken } from "@/lib/crypto";
import { CONNECTORS, PROVIDER_LABEL } from "./connectors";
import type { CalendarConnector, OAuthCredentials, Provider } from "./connectors/types";
import { normalizeIcsUrl } from "./connectors/proton";
import { authUrl, exchangeCode, fetchAccountName, oauthErrorMessage } from "./connectors/oauth";

export type AccountRow = typeof calendarAccounts.$inferSelect;

/** 8 calendar colors tested for contrast on the dark card (#161615). */
export const CALENDAR_COLORS = ["#7FA6D9", "#A89BE0", "#E0B567", "#8DB8A9", "#F08A6E", "#D98BB4", "#9CC76E", "#C9C6BE"];
const PROVIDER_COLOR: Record<Provider, string> = { google: "#7FA6D9", microsoft: "#A89BE0", icloud: "#E0B567", proton: "#8DB8A9" };

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const redirectUri = (p: "google" | "microsoft") => `${appUrl()}/api/calendar/${p}/callback`;

export function readCredentials<T>(acc: Pick<AccountRow, "credentials">): T | null {
  if (!acc.credentials) return null;
  try {
    return JSON.parse(decrypt(acc.credentials)) as T;
  } catch {
    return null;
  }
}

export async function writeCredentials(accountId: number, creds: unknown) {
  await db.update(calendarAccounts).set({ credentials: encrypt(JSON.stringify(creds)) }).where(eq(calendarAccounts.id, accountId));
}

export function connectorFor(acc: AccountRow): CalendarConnector {
  const creds = readCredentials<unknown>(acc);
  if (!creds) throw new Error("Account has no credentials. Reconnect it.");
  return CONNECTORS[acc.provider](creds, {
    appUrl: appUrl(),
    saveCredentials: (c: OAuthCredentials) => writeCredentials(acc.id, c),
  });
}

export async function getAccount(id: number) {
  const [a] = await db.select().from(calendarAccounts).where(eq(calendarAccounts.id, id));
  return a ?? null;
}

/** Adds / refreshes calendars of an account after connect. New calendars get provider colors. */
export async function refreshCalendarList(acc: AccountRow) {
  const remote = await connectorFor(acc).listCalendars();
  const existing = await db.select().from(calendars).where(eq(calendars.accountId, acc.id));
  const anyDefault = (await db.select({ id: calendars.id }).from(calendars).where(eq(calendars.isDefaultTarget, true))).length > 0;
  let madeDefault = anyDefault;
  for (const r of remote) {
    const ex = existing.find((e) => e.remoteId === r.remoteId);
    if (ex) {
      await db.update(calendars).set({ name: r.name, canWrite: r.canWrite && acc.provider !== "proton", timeZone: r.timeZone ?? null }).where(eq(calendars.id, ex.id));
      continue;
    }
    const canWrite = r.canWrite && acc.provider !== "proton";
    const isDefault = !madeDefault && canWrite && !!r.primary;
    if (isDefault) madeDefault = true;
    await db.insert(calendars).values({
      accountId: acc.id,
      remoteId: r.remoteId,
      name: r.name,
      color: pickColor(r.color, acc.provider),
      canWrite,
      timeZone: r.timeZone ?? null,
      isDefaultTarget: isDefault,
      // Shared / subscribed calendars (holidays, birthdays) start hidden; the user can enable them.
      enabled: !!r.primary || remote.length <= 3 || canWrite,
    });
  }
  const gone = existing.filter((e) => !remote.some((r) => r.remoteId === e.remoteId)).map((e) => e.id);
  if (gone.length) await db.delete(calendars).where(inArray(calendars.id, gone));
}

function pickColor(remote: string | null | undefined, p: Provider) {
  if (remote && /^#[0-9a-f]{6}$/i.test(remote)) {
    // Snap to the nearest palette color so contrast stays tested.
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [r, g, b] = rgb(remote);
    let best = PROVIDER_COLOR[p];
    let bd = Infinity;
    for (const c of CALENDAR_COLORS) {
      const [r2, g2, b2] = rgb(c);
      const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
      if (d < bd) [bd, best] = [d, c];
    }
    return best;
  }
  return PROVIDER_COLOR[p];
}

/* ---------- Connect flows ---------- */

/** Step 1 of Google / Microsoft: store the user's own OAuth client (encrypted), return the consent URL. */
export async function startOAuth(provider: "google" | "microsoft", input: { label?: string; clientId: string; clientSecret: string; accountId?: number }) {
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret.trim();
  if (!clientId || !clientSecret) throw new Error("Client ID and secret are required.");
  const state = randomToken(24);
  let accountId = input.accountId;
  if (accountId) {
    const acc = await getAccount(accountId);
    if (!acc || acc.provider !== provider) throw new Error("Account not found.");
    const prev = readCredentials<OAuthCredentials>(acc) ?? { clientId, clientSecret };
    await writeCredentials(accountId, { ...prev, clientId, clientSecret, state });
  } else {
    const [acc] = await db
      .insert(calendarAccounts)
      .values({
        provider,
        label: input.label?.trim() || PROVIDER_LABEL[provider],
        status: "pending",
        credentials: encrypt(JSON.stringify({ clientId, clientSecret, state } satisfies OAuthCredentials)),
      })
      .returning();
    accountId = acc.id;
  }
  return authUrl(provider, { clientId, clientSecret }, redirectUri(provider), `${accountId}.${state}`);
}

/** Step 2: OAuth callback. Returns the account id or throws a readable error. */
export async function finishOAuth(provider: "google" | "microsoft", params: URLSearchParams): Promise<number> {
  const [idPart, state] = (params.get("state") ?? "").split(".");
  const acc = await getAccount(Number(idPart));
  if (!acc || acc.provider !== provider) throw new Error("Unknown connect request. Start again from the Calendar page.");
  const creds = readCredentials<OAuthCredentials>(acc);
  if (!creds?.state || creds.state !== state) throw new Error("The connect request expired. Start again.");
  const err = params.get("error");
  if (err) {
    const msg = oauthErrorMessage(provider, err, params.get("error_description") ?? "");
    await db.update(calendarAccounts).set({ status: acc.lastSyncAt ? "reconnect" : "error", lastError: msg }).where(eq(calendarAccounts.id, acc.id));
    throw new Error(msg);
  }
  const code = params.get("code");
  if (!code) throw new Error("Missing authorization code.");
  const next = await exchangeCode(provider, creds, code, redirectUri(provider), fetch);
  delete next.state;
  let accountName: string | null = acc.accountName;
  try {
    accountName = (await fetchAccountName(provider, next.accessToken ?? "", fetch)) ?? accountName;
  } catch {}
  await db
    .update(calendarAccounts)
    .set({ credentials: encrypt(JSON.stringify(next)), status: "ok", lastError: null, accountName, syncRequestedAt: new Date() })
    .where(eq(calendarAccounts.id, acc.id));
  const fresh = (await getAccount(acc.id))!;
  await refreshCalendarList(fresh);
  return acc.id;
}

/** iCloud: Apple ID + app-specific password. Validates by listing calendars. */
export async function connectIcloud(input: { label?: string; username: string; password: string }) {
  const username = input.username.trim();
  const password = input.password.trim().replace(/\s+/g, "");
  if (!username || !password) throw new Error("Apple ID and app-specific password are required.");
  const creds = { username, password };
  const probe = CONNECTORS.icloud(creds, {});
  await probe.listCalendars(); // throws "Use an app-specific password" on 401
  const [acc] = await db
    .insert(calendarAccounts)
    .values({ provider: "icloud", label: input.label?.trim() || "iCloud", accountName: username, status: "ok", credentials: encrypt(JSON.stringify(creds)), syncRequestedAt: new Date() })
    .returning();
  await refreshCalendarList(acc);
  return acc.id;
}

/** Proton: "Share with anyone" ICS link, read-only. */
export async function connectProton(input: { label?: string; url: string }) {
  const url = normalizeIcsUrl(input.url);
  if (!/^https:\/\//i.test(url)) throw new Error("Paste the full https:// share link from Proton Calendar.");
  const creds = { url };
  await CONNECTORS.proton(creds, {}).listCalendars();
  const [acc] = await db
    .insert(calendarAccounts)
    .values({ provider: "proton", label: input.label?.trim() || "Proton", accountName: "Shared link", status: "ok", credentials: encrypt(JSON.stringify(creds)), syncRequestedAt: new Date() })
    .returning();
  await refreshCalendarList(acc);
  return acc.id;
}

export async function disconnectAccount(id: number) {
  await db.delete(calendarAccounts).where(eq(calendarAccounts.id, id));
}

export async function listAccounts() {
  return db.select().from(calendarAccounts).orderBy(asc(calendarAccounts.id));
}

export async function requestSync(accountId?: number) {
  const q = db.update(calendarAccounts).set({ syncRequestedAt: new Date() });
  await (accountId ? q.where(eq(calendarAccounts.id, accountId)) : q.where(and(eq(calendarAccounts.sample, false))));
}
