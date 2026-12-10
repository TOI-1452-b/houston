// Connections service (VITA-153): "Continue with Google / Microsoft", account cards, worker checks,
// disconnect, and the guided iCloud / Proton setup. UI (Settings › Connections), the
// /api/connect routes, the worker and MCP all call this file. Tokens never leave it.
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { calendarAccounts, calendars, connections, mailAccounts } from "@/db/schema";
import { decrypt, encrypt, safeEqual } from "@/lib/crypto";
import { getActiveModules } from "@/server/dashboard";
import { appUrl } from "@/server/auth/url";
import { notify } from "@/server/notify";
import * as calendar from "@/server/calendar/accounts";
import * as mail from "@/server/mail/accounts";
import { createConnector, type PasswordCredentials } from "@/server/mail/connectors";
import { syncAccount as syncMailAccount } from "@/server/mail/sync";
import { CONNECTORS } from "@/server/calendar/connectors";
import { normalizeIcsUrl } from "@/server/calendar/connectors/proton";
import { clientStatus, getAppClient, redirectUriFor } from "./client";
import {
  buildAuthUrl,
  challengeFor,
  CONNECT_MODULES,
  ConnectError,
  createVerifier,
  describeOAuthError,
  exchangeCode,
  fetchProfile,
  grantedModules,
  MS_CONSUMER_TENANT,
  parseScopes,
  permissionLabels,
  PROVIDER_NAME,
  randomUrlToken,
  refreshTokens,
  revokeGrant,
  testAppClient,
  type ConnectModule,
  type ConnectProvider,
  type FetchFn,
} from "./providers";
import { readTokens, sealTokens } from "./tokens";
import { settingsHref } from "@/lib/settings-sections";

export { ConnectError, PROVIDER_NAME, type ConnectModule, type ConnectProvider };
export const isConnectProvider = (p: string): p is ConnectProvider => p === "google" || p === "microsoft";

/* ================= Start / callback ================= */

export const CONNECT_COOKIE = "houston_connect";
export const CONNECT_COOKIE_PATH = "/api/connect";
const FLOW_TTL_MS = 10 * 60_000;

/** What travels (encrypted) in the httpOnly cookie between start and callback. */
type FlowState = { p: ConnectProvider; s: string; v: string; m: ConnectModule[]; c: number | null; r: string; t: number };

/** Only same-origin paths ("/calendar", "/mail?settings=connections"); anything else → Settings › Connections. */
export function safeReturnTo(r: string | null | undefined): string {
  return r && /^\/(?![/\\])[^\s]*$/.test(r) ? r : settingsHref("connections");
}

/** Adds query params to a path that may carry a #hash. */
export function withQuery(path: string, params: Record<string, string>): string {
  const [base, hash] = path.split("#", 2);
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${new URLSearchParams(params)}${hash ? `#${hash}` : ""}`;
}

/** Modules to ask permissions for: the active ones (dashboard widgets), plus what the connection already has. */
async function modulesToRequest(provider: ConnectProvider, requested: ConnectModule[] | undefined, existingScopes: string[]): Promise<ConnectModule[]> {
  const active = await getActiveModules();
  const want = new Set<ConnectModule>(requested?.length ? requested : CONNECT_MODULES.filter((m) => active.has(m)));
  for (const m of grantedModules(provider, existingScopes)) want.add(m);
  return CONNECT_MODULES.filter((m) => want.has(m));
}

/**
 * Start "Continue with …": PKCE verifier + state go into an encrypted cookie, the user goes to the
 * provider. `connectionId` = reconnect / grant more permissions for that account.
 */
export async function startConnect(
  provider: ConnectProvider,
  opts: { modules?: ConnectModule[]; connectionId?: number | null; returnTo?: string | null } = {},
): Promise<{ url: string; cookie: string }> {
  const client = await getAppClient(provider);
  if (!client) throw new ConnectError(`${PROVIDER_NAME[provider]} sign-in is not set up yet. Follow the one-time setup in Settings › Connections.`, "config");
  const existing = opts.connectionId ? await getConnectionRow(opts.connectionId) : null;
  if (opts.connectionId && (!existing || existing.provider !== provider)) throw new ConnectError("That connection no longer exists.", "failed");
  const modules = await modulesToRequest(provider, opts.modules, existing?.scopes ?? []);
  if (!modules.length) throw new ConnectError("Add the Calendar or Mail widget to the dashboard first: permissions are only asked for modules you use.", "config");
  const flow: FlowState = { p: provider, s: randomUrlToken(24), v: createVerifier(), m: modules, c: existing?.id ?? null, r: safeReturnTo(opts.returnTo), t: Date.now() };
  const url = buildAuthUrl({
    provider,
    client,
    redirectUri: redirectUriFor(provider),
    state: flow.s,
    codeChallenge: challengeFor(flow.v),
    modules,
    loginHint: existing?.email,
  });
  return { url, cookie: encrypt(JSON.stringify(flow)) };
}

function readFlow(cookie: string | null | undefined): FlowState | null {
  if (!cookie) return null;
  try {
    return JSON.parse(decrypt(cookie)) as FlowState;
  } catch {
    return null;
  }
}

export type ConnectResult = {
  connectionId: number;
  email: string;
  returnTo: string;
  calendars: string[] | null;
  mail: boolean;
};

/** Callback: verify state, exchange the code (with the PKCE verifier), store the connection, link calendar + mail. */
export async function finishConnect(
  provider: ConnectProvider,
  params: URLSearchParams,
  cookie: string | null | undefined,
  f: FetchFn = fetch,
): Promise<ConnectResult> {
  const flow = readFlow(cookie);
  const state = params.get("state") ?? "";
  if (!flow || flow.p !== provider || Date.now() - flow.t > FLOW_TTL_MS || !state || !safeEqual(flow.s, state)) {
    throw Object.assign(new ConnectError("The sign-in expired or was started in another browser. Click Continue again.", "failed"), { returnTo: flow?.r });
  }
  const fail = (e: ConnectError) => Object.assign(e, { returnTo: flow.r });
  if (params.get("error")) throw fail(describeOAuthError(provider, params.get("error"), params.get("error_description")));
  const code = params.get("code");
  if (!code) throw fail(new ConnectError(`${PROVIDER_NAME[provider]} returned no authorization code. Try again.`, "failed"));
  const client = await getAppClient(provider);
  if (!client) throw fail(new ConnectError(`${PROVIDER_NAME[provider]} sign-in is not set up.`, "config"));

  try {
    const tokens = await exchangeCode({ provider, client, code, redirectUri: redirectUriFor(provider), verifier: flow.v, modules: flow.m }, f);
    const profile = await fetchProfile(provider, tokens, f);
    const target = flow.c ? await getConnectionRow(flow.c) : null;
    if (target && target.email !== profile.email) {
      throw new ConnectError(`You signed in as ${profile.email}, but this card is for ${target.email}. Reconnect with ${target.email}, or use Continue with ${PROVIDER_NAME[provider]} to add the other account.`, "failed");
    }
    const [prev] = await db.select().from(connections).where(and(eq(connections.provider, provider), eq(connections.email, profile.email)));
    // Google lists every granted scope (include_granted_scopes); Microsoft only this request's: keep the union.
    const scopes = [...new Set([...(prev?.scopes ?? []), ...tokens.scopes])].sort();
    const values = {
      displayName: profile.name,
      tenantId: profile.tenantId,
      tokens: sealTokens({ refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, expiresAt: tokens.expiresAt }),
      scopes,
      status: "ok" as const,
      lastError: null,
      lastCheckAt: new Date(),
    };
    const id = prev
      ? (await db.update(connections).set(values).where(eq(connections.id, prev.id)).returning({ id: connections.id }))[0].id
      : (await db.insert(connections).values({ provider, email: profile.email, ...values }).returning({ id: connections.id }))[0].id;

    const conn = { id, provider, email: profile.email, name: profile.name };
    const access = { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt };
    const granted = grantedModules(provider, scopes);
    let cals: string[] | null = null;
    let mailLinked = false;
    if (granted.includes("calendar")) {
      cals = (await calendar.linkConnection(conn, access)).calendars;
    }
    if (granted.includes("mail")) {
      const mailId = await mail.linkConnection(conn, access);
      mailLinked = true;
      void syncMailAccount(mailId).catch((e) => console.error("[connections] first mail sync", e));
    }
    await calendar.clearConnectionReconnect(id);
    await mail.clearConnectionReconnect(id);
    return { connectionId: id, email: profile.email, returnTo: flow.r, calendars: cals, mail: mailLinked };
  } catch (e) {
    if (e instanceof ConnectError) throw fail(e);
    throw fail(new ConnectError(`Connecting failed: ${e instanceof Error ? e.message : String(e)}`, "failed"));
  }
}

/** Absolute link that starts the flow in the browser (MCP get_connect_link, widgets). */
export function connectLink(provider: ConnectProvider, opts: { connectionId?: number; returnTo?: string; modules?: ConnectModule[] } = {}): string {
  const q = new URLSearchParams();
  if (opts.connectionId) q.set("connection", String(opts.connectionId));
  if (opts.returnTo) q.set("returnTo", opts.returnTo);
  if (opts.modules?.length) q.set("modules", opts.modules.join(","));
  const qs = q.toString();
  return `${appUrl()}/api/connect/${provider}/start${qs ? `?${qs}` : ""}`;
}

/* ================= Reading ================= */

async function getConnectionRow(id: number) {
  const [row] = await db.select().from(connections).where(eq(connections.id, id));
  return row ?? null;
}

export type CardStatus = "connected" | "syncing" | "reconnect" | "error";

/** One account card in Settings › Connections. Never contains tokens or passwords. */
export type ConnectionCard = {
  key: string;
  kind: "oauth" | "icloud" | "proton";
  provider: "google" | "microsoft" | "icloud" | "proton";
  connectionId: number | null;
  email: string;
  name: string | null;
  work: boolean;
  status: CardStatus;
  statusText: string;
  error: string | null;
  lastSync: string | null;
  calendar: { linked: boolean; names: string[]; accountIds: number[] };
  mail: { linked: boolean; address: string | null; accountIds: number[] };
  /** Active modules this sign-in has no permission for yet (incremental consent). */
  missing: ConnectModule[];
  permissions: string[];
};

const latest = (...d: (Date | null | undefined)[]) => {
  const t = d.filter(Boolean).map((x) => x!.getTime());
  return t.length ? new Date(Math.max(...t)).toISOString() : null;
};

function statusOf(parts: { reconnect: boolean; error: string | null; syncing: boolean }): { status: CardStatus; statusText: string } {
  if (parts.reconnect) return { status: "reconnect", statusText: "Needs reconnect" };
  if (parts.error) return { status: "error", statusText: "Sync problem" };
  if (parts.syncing) return { status: "syncing", statusText: "Syncing" };
  return { status: "connected", statusText: "Connected" };
}

function isIcloudMail(credentials: string | null): boolean {
  if (!credentials) return false;
  try {
    const c = JSON.parse(decrypt(credentials)) as Partial<PasswordCredentials>;
    return c.kind === "password" && /mail\.me\.com$/i.test(c.imapHost ?? "");
  } catch {
    return false;
  }
}

export async function listConnectionCards(): Promise<ConnectionCard[]> {
  const [conns, calAccs, mailAccs, cals, active] = await Promise.all([
    db.select().from(connections).orderBy(asc(connections.id)),
    db.select().from(calendarAccounts).where(eq(calendarAccounts.sample, false)).orderBy(asc(calendarAccounts.id)),
    db.select().from(mailAccounts).where(eq(mailAccounts.isSample, false)).orderBy(asc(mailAccounts.id)),
    db.select({ accountId: calendars.accountId, name: calendars.name, enabled: calendars.enabled }).from(calendars).orderBy(asc(calendars.id)),
    getActiveModules(),
  ]);
  const calNames = (ids: number[]) => cals.filter((c) => ids.includes(c.accountId) && c.enabled).map((c) => c.name);
  const cards: ConnectionCard[] = [];

  for (const c of conns) {
    const ca = calAccs.filter((a) => a.connectionId === c.id);
    const ma = mailAccs.filter((a) => a.connectionId === c.id);
    const granted = grantedModules(c.provider, c.scopes);
    const reconnect = c.status === "reconnect" || ca.some((a) => a.status === "reconnect") || ma.some((a) => a.status === "needs_auth");
    const err = c.lastError ?? ca.find((a) => a.status === "error")?.lastError ?? ma.find((a) => a.status === "error")?.lastError ?? null;
    cards.push({
      key: `conn:${c.id}`,
      kind: "oauth",
      provider: c.provider,
      connectionId: c.id,
      email: c.email,
      name: c.displayName,
      work: c.provider === "microsoft" && !!c.tenantId && c.tenantId !== MS_CONSUMER_TENANT,
      ...statusOf({ reconnect, error: err, syncing: ca.some((a) => !a.lastSyncAt) || ma.some((a) => a.status === "syncing" || !a.lastSyncAt) }),
      error: reconnect ? (c.lastError ?? `Access to ${c.email} stopped working. Reconnect to sign in again.`) : err,
      lastSync: latest(...ca.map((a) => a.lastSyncAt), ...ma.map((a) => a.lastSyncAt)),
      calendar: { linked: ca.length > 0, names: calNames(ca.map((a) => a.id)), accountIds: ca.map((a) => a.id) },
      mail: { linked: ma.length > 0, address: ma[0]?.address ?? null, accountIds: ma.map((a) => a.id) },
      missing: CONNECT_MODULES.filter((m) => active.has(m) && !granted.includes(m)),
      permissions: permissionLabels(c.provider, c.scopes),
    });
  }

  // iCloud: calendar (CalDAV) and mail (IMAP) with one app-specific password, grouped by Apple ID.
  const icloud = new Map<string, { cal: typeof calAccs; mail: typeof mailAccs }>();
  const bucket = (email: string) => {
    const k = email.toLowerCase();
    if (!icloud.has(k)) icloud.set(k, { cal: [], mail: [] });
    return icloud.get(k)!;
  };
  for (const a of calAccs) if (a.provider === "icloud" && !a.connectionId) bucket(a.accountName ?? a.label).cal.push(a);
  for (const a of mailAccs) if (a.provider === "imap" && isIcloudMail(a.credentials)) bucket(a.address).mail.push(a);
  for (const [email, g] of icloud) cards.push(guidedCard("icloud", email, g.cal, g.mail, calNames));

  // Proton: ICS calendar links and Bridge mailboxes are separate logins, one card each.
  for (const a of calAccs.filter((x) => x.provider === "proton")) cards.push(guidedCard("proton", a.label, [a], [], calNames));
  for (const a of mailAccs.filter((x) => x.provider === "proton_bridge")) cards.push(guidedCard("proton", a.address, [], [a], calNames));
  return cards;
}

function guidedCard(
  provider: "icloud" | "proton",
  email: string,
  ca: (typeof calendarAccounts.$inferSelect)[],
  ma: (typeof mailAccounts.$inferSelect)[],
  calNames: (ids: number[]) => string[],
): ConnectionCard {
  const reconnect = ca.some((a) => a.status === "reconnect") || ma.some((a) => a.status === "needs_auth");
  const disconnected = ca.every((a) => a.status === "disconnected") && ma.every((a) => !a.credentials);
  const err = ca.find((a) => a.status === "error")?.lastError ?? ma.find((a) => a.status === "error")?.lastError ?? null;
  const s = disconnected ? { status: "error" as const, statusText: "Disconnected" } : statusOf({ reconnect, error: err, syncing: ca.some((a) => !a.lastSyncAt) || ma.some((a) => a.status === "syncing") });
  return {
    key: `${provider}:${ca.map((a) => a.id).join(".")}:${ma.map((a) => a.id).join(".")}`,
    kind: provider,
    provider,
    connectionId: null,
    email,
    name: null,
    work: false,
    ...s,
    error: disconnected ? "Disconnected. Data is kept as last synced." : reconnect ? (ca.find((a) => a.lastError)?.lastError ?? ma.find((a) => a.lastError)?.lastError ?? "The password stopped working.") : err,
    lastSync: latest(...ca.map((a) => a.lastSyncAt), ...ma.map((a) => a.lastSyncAt)),
    calendar: { linked: ca.length > 0, names: calNames(ca.map((a) => a.id)), accountIds: ca.map((a) => a.id) },
    mail: { linked: ma.length > 0, address: ma[0]?.address ?? null, accountIds: ma.map((a) => a.id) },
    missing: [],
    permissions:
      provider === "icloud"
        ? ["App-specific password", ...(ca.length ? ["CalDAV read and write"] : []), ...(ma.length ? ["IMAP and SMTP"] : [])]
        : ca.length
          ? ["Read-only share link"]
          : ["Proton Mail Bridge"],
  };
}

/** MCP list_connections: provider, account, status, modules, last sync. Never tokens. */
export async function listConnectionsForMcp() {
  return (await listConnectionCards()).map((c) => ({
    provider: c.provider,
    account: c.email,
    status: c.statusText,
    modules: [...(c.calendar.linked ? ["calendar"] : []), ...(c.mail.linked ? ["mail"] : [])],
    missingPermissions: c.missing,
    lastSync: c.lastSync,
    problem: c.error,
  }));
}

export async function setupStatus() {
  const [google, microsoft] = await Promise.all([clientStatus("google"), clientStatus("microsoft")]);
  return { google, microsoft };
}

/* ================= Setup test ================= */

export async function testSetup(provider: ConnectProvider, f: FetchFn = fetch) {
  const client = await getAppClient(provider);
  if (!client) return { ok: false, message: "Paste and save the client ID and secret first." };
  return testAppClient({ provider, client, redirectUri: redirectUriFor(provider) }, f);
}

/* ================= Worker: keep tokens alive, detect dead grants ================= */

const CHECK_EVERY_MS = 6 * 3600_000;

/**
 * Refresh one connection's token. Success → status ok (and accounts waiting for a reconnect sync
 * again). A rejected refresh token → "Needs reconnect" on the card, calendar and mail, plus a notification.
 */
export async function checkConnection(id: number, f: FetchFn = fetch): Promise<"ok" | "reconnect" | "skipped" | "error"> {
  const row = await getConnectionRow(id);
  if (!row) return "skipped";
  const tokens = readTokens(row);
  const client = await getAppClient(row.provider);
  if (!tokens || !client) return "skipped";
  try {
    const next = await refreshTokens({ provider: row.provider, client, refreshToken: tokens.refreshToken, scopes: row.scopes }, f);
    await db
      .update(connections)
      .set({ tokens: sealTokens({ refreshToken: next.refreshToken, accessToken: next.accessToken, expiresAt: next.expiresAt }), status: "ok", lastError: null, lastCheckAt: new Date() })
      .where(eq(connections.id, id));
    if (row.status === "reconnect") {
      await calendar.clearConnectionReconnect(id);
      await mail.clearConnectionReconnect(id);
    }
    return "ok";
  } catch (e) {
    const err = e instanceof ConnectError ? e : new ConnectError(String(e), "failed");
    if (err.code === "reconnect") {
      await db.update(connections).set({ status: "reconnect", lastError: err.message }).where(eq(connections.id, id));
      await calendar.markConnectionReconnect(id, err.message);
      await mail.markConnectionReconnect(id, err.message);
      if (row.status !== "reconnect") {
        await notify({
          type: "message",
          title: `${PROVIDER_NAME[row.provider]} account needs reconnect`,
          body: `${row.email} stopped syncing: ${err.message}`,
          shortText: "An account needs reconnect",
          link: settingsHref("connections"),
          key: `connection_reconnect:${id}:${new Date().toISOString().slice(0, 10)}`,
        }).catch((x) => console.error("[connections] notify", x));
      }
      return "reconnect";
    }
    // Setup problems (wrong secret) show on the card; network errors are retried next run.
    if (err.code !== "network") await db.update(connections).set({ lastError: err.message }).where(eq(connections.id, id));
    return "error";
  }
}

/** Worker job: check connections every 6 h, or right away when a module reported an auth problem. */
export async function runConnectionChecks(now = Date.now(), f: FetchFn = fetch) {
  const rows = await db.select().from(connections).where(eq(connections.status, "ok"));
  const results: Record<number, string> = {};
  for (const r of rows) {
    const [calBad] = await db.select({ id: calendarAccounts.id }).from(calendarAccounts).where(and(eq(calendarAccounts.connectionId, r.id), eq(calendarAccounts.status, "reconnect")));
    const [mailBad] = await db.select({ id: mailAccounts.id }).from(mailAccounts).where(and(eq(mailAccounts.connectionId, r.id), eq(mailAccounts.status, "needs_auth")));
    const due = !r.lastCheckAt || now - r.lastCheckAt.getTime() > CHECK_EVERY_MS || !!calBad || !!mailBad;
    if (due) results[r.id] = await checkConnection(r.id, f);
  }
  return results;
}

/** Worker job: remind 30 days before the Microsoft client secret expires (and once when it has). */
export async function checkSecretExpiry(now = new Date()) {
  const s = await clientStatus("microsoft", now);
  if (!s.configured || s.secretDaysLeft == null || s.secretDaysLeft > 30) return null;
  const expired = s.secretDaysLeft <= 0;
  await notify({
    type: "message",
    title: expired ? "Microsoft sign-in secret has expired" : `Microsoft sign-in secret expires in ${s.secretDaysLeft} days`,
    body: expired
      ? "Outlook calendars and mail stop syncing. Create a new client secret in Microsoft Entra and paste it in Settings › Connections."
      : `Create a new client secret in Microsoft Entra before ${s.secretExpiresAt} and paste it in Settings › Connections, or Outlook calendars and mail stop syncing.`,
    link: settingsHref("connections"),
    key: `ms_secret_expiry:${s.secretExpiresAt}:${expired ? "expired" : "30d"}`,
  });
  return s.secretDaysLeft;
}

/* ================= Disconnect ================= */

export type DisconnectResult = { revoked: boolean; manualUrl: string | null; message: string };

/**
 * Disconnect a Google / Microsoft sign-in: revoke at the provider, delete the local tokens, and keep
 * or delete the synced calendars and mail.
 */
export async function disconnectConnection(id: number, keepData: boolean, f: FetchFn = fetch): Promise<DisconnectResult> {
  const row = await getConnectionRow(id);
  if (!row) throw new Error("That connection no longer exists.");
  const tokens = readTokens(row);
  const work = row.provider === "microsoft" && !!row.tenantId && row.tenantId !== MS_CONSUMER_TENANT;
  const r = tokens ? await revokeGrant(row.provider, tokens.refreshToken, { work }, f) : { revoked: true };
  const cal = await calendar.accountsForConnection(id);
  const ml = await mail.accountsForConnection(id);
  await calendar.detachAccounts(cal.map((a) => a.id), keepData);
  await mail.detachAccounts(ml.map((a) => a.id), keepData);
  await db.delete(connections).where(eq(connections.id, id));
  const data = keepData ? "Synced calendars and mail are kept." : "Synced calendars and mail were deleted.";
  return {
    revoked: r.revoked,
    manualUrl: r.manualUrl ?? null,
    message: r.revoked
      ? `${row.email} is disconnected and ${PROVIDER_NAME[row.provider]} access was revoked. ${data}`
      : `${row.email} is disconnected and its tokens are deleted. ${PROVIDER_NAME[row.provider]} has no way to revoke access from here: remove the app on the page that opens. ${data}`,
  };
}

/** Disconnect an iCloud / Proton card: delete the stored password or link; keep or delete data. */
export async function disconnectGuided(input: { calendarAccountIds: number[]; mailAccountIds: number[]; provider: "icloud" | "proton" }, keepData: boolean): Promise<DisconnectResult> {
  await calendar.detachAccounts(input.calendarAccountIds, keepData);
  await mail.detachAccounts(input.mailAccountIds, keepData);
  const data = keepData ? "Synced data is kept." : "Synced data was deleted.";
  return input.provider === "icloud"
    ? { revoked: false, manualUrl: "https://account.apple.com/account/manage", message: `The app-specific password is deleted here. Revoke it under Sign-In and Security › App-Specific Passwords on the page that opens. ${data}` }
    : { revoked: false, manualUrl: null, message: `Disconnected. ${data} To stop sharing a Proton calendar, delete its share link in Proton Calendar.` };
}

/* ================= Guided iCloud / Proton ================= */

export const ICLOUD_MAIL: Omit<PasswordCredentials, "kind" | "user" | "pass"> = mail.IMAP_PRESETS.icloud;
const cleanAppPassword = (p: string) => p.trim().replace(/\s+/g, "");

/** iCloud Mail signs in with the @icloud.com address (which can differ from the Apple ID). */
function icloudMailCreds(address: string, password: string): PasswordCredentials {
  return { kind: "password", user: address, pass: cleanAppPassword(password), ...ICLOUD_MAIL };
}

/** The iCloud Mail address: given, or the Apple ID when that already is an iCloud address. */
function icloudMailAddress(input: { email: string; mailAddress?: string | null }): string {
  const a = (input.mailAddress?.trim() || input.email.trim()).toLowerCase();
  if (!/@(icloud|me|mac)\.com$/i.test(a)) throw new Error("Enter your iCloud Mail address (ending in @icloud.com). Your Apple ID email is not a mailbox at iCloud.");
  return a;
}

function validateIcloud(email: string, password: string) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) throw new Error("Enter the email address of your Apple ID.");
  if (!/^[a-z]{4}-?[a-z]{4}-?[a-z]{4}-?[a-z]{4}$/i.test(cleanAppPassword(password))) {
    throw new Error("That doesn't look like an app-specific password. It has 16 letters, shown as xxxx-xxxx-xxxx-xxxx.");
  }
}

/** Step "Check": find calendars (CalDAV) and mail folders (IMAP) before anything is saved. */
export async function detectIcloud(input: { email: string; mailAddress?: string | null; password: string; modules: ConnectModule[] }) {
  validateIcloud(input.email, input.password);
  const email = input.email.trim().toLowerCase();
  const out: { calendars: string[] | null; folders: string[] | null } = { calendars: null, folders: null };
  if (input.modules.includes("calendar")) {
    try {
      const list = await CONNECTORS.icloud({ username: email, password: cleanAppPassword(input.password) }, {}).listCalendars();
      out.calendars = list.map((c) => c.name);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      // Apple answers wrong credentials with an empty discovery instead of a 401.
      if (/discovery failed|current-user-principal|401|app-specific/i.test(m)) {
        throw new Error("Apple didn't accept this Apple ID and password. Use the 16-letter app-specific password you just created, not your Apple ID password, and check the email.");
      }
      throw e;
    }
  }
  if (input.modules.includes("mail")) {
    const address = icloudMailAddress(input);
    const conn = createConnector({ id: 0, provider: "imap", method: "imap_password", address }, icloudMailCreds(address, input.password), async () => {});
    try {
      await conn.verify();
      out.folders = (await conn.listFolders()).map((f) => f.name);
    } catch (e) {
      throw new Error(e instanceof Error && "hint" in e ? `${e.message}. ${(e as { hint: string }).hint}` : String(e instanceof Error ? e.message : e));
    } finally {
      await conn.close?.().catch(() => {});
    }
  }
  return out;
}

/** Step "Save": one app-specific password for calendar and mail; existing accounts of this Apple ID are updated. */
export async function connectIcloud(input: { email: string; mailAddress?: string | null; password: string; modules: ConnectModule[] }) {
  validateIcloud(input.email, input.password);
  const email = input.email.trim().toLowerCase();
  if (input.modules.includes("calendar")) await calendar.connectIcloud({ username: email, password: input.password, label: "iCloud" });
  if (input.modules.includes("mail")) {
    const address = icloudMailAddress(input);
    const id = await mail.createAccount({ provider: "imap", method: "imap_password", address, label: `iCloud · ${address.split("@")[1]}`, credentials: icloudMailCreds(address, input.password) });
    void syncMailAccount(id).catch((e) => console.error("[connections] first iCloud mail sync", e));
  }
}

export async function detectProtonCalendar(url: string) {
  const u = normalizeIcsUrl(url);
  if (!/^https:\/\/calendar\.proton\.me\//i.test(u) && !/^https:\/\//i.test(u)) throw new Error("Paste the full https:// share link from Proton Calendar.");
  const list = await CONNECTORS.proton({ url: u }, {}).listCalendars();
  return { calendars: list.map((c) => c.name) };
}

export async function connectProtonCalendar(url: string, label?: string) {
  return calendar.connectProton({ url, label });
}

function bridgeCreds(address: string, password: string): PasswordCredentials {
  return { kind: "password", user: address.trim(), pass: password.trim(), ...mail.IMAP_PRESETS.proton };
}

export async function detectProtonBridge(input: { address: string; password: string }) {
  if (!input.address.includes("@") || !input.password.trim()) throw new Error("Enter the address and the Bridge password shown in Proton Mail Bridge.");
  const conn = createConnector({ id: 0, provider: "proton_bridge", method: "proton_bridge", address: input.address }, bridgeCreds(input.address, input.password), async () => {});
  try {
    await conn.verify();
    return { folders: (await conn.listFolders()).map((f) => f.name) };
  } catch (e) {
    throw new Error(e instanceof Error && "hint" in e ? `${e.message}. ${(e as { hint: string }).hint}` : String(e instanceof Error ? e.message : e));
  } finally {
    await conn.close?.().catch(() => {});
  }
}

export async function connectProtonBridge(input: { address: string; password: string }) {
  const id = await mail.createAccount({ provider: "proton_bridge", method: "proton_bridge", address: input.address, credentials: bridgeCreds(input.address, input.password) });
  void syncMailAccount(id).catch((e) => console.error("[connections] first Proton mail sync", e));
  return id;
}

export { parseScopes };
