import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, type MailMethod, type MailProvider } from "@/db/schema/mail";
import { decrypt, encrypt } from "@/lib/crypto";
import { createConnector } from "./connectors";
import type { MailConnector, MailCredentials, OAuthCredentials, PasswordCredentials } from "./connectors/types";
import { normalizeAddress } from "./addresses";
import { saveRotatedRefreshToken, sharedTokens } from "@/server/connections/tokens";
import { syncProgress, type SyncProgress } from "./sync-progress";

export const PROVIDER_COLORS: Record<MailProvider, string> = {
  gmail: "#7FA6D9",
  microsoft: "#A89BE0",
  imap: "#E0B567",
  proton_bridge: "#8DB8A9",
};

export const PROVIDER_NAMES: Record<MailProvider, string> = {
  gmail: "Gmail",
  microsoft: "Outlook",
  imap: "iCloud",
  proton_bridge: "Proton",
};

export const METHOD_LABELS: Record<MailMethod, string> = {
  gmail_api: "Gmail API · OAuth",
  graph: "Microsoft Graph · OAuth",
  imap_password: "IMAP / SMTP · app password",
  proton_bridge: "Proton Mail Bridge container · IMAP / SMTP",
};

/** IMAP/SMTP presets for the connect dialogs. */
export const IMAP_PRESETS = {
  icloud: {
    imapHost: "imap.mail.me.com",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "smtp.mail.me.com",
    smtpPort: 587,
    smtpSecure: false,
  },
  gmail: {
    imapHost: "imap.gmail.com",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    smtpSecure: true,
  },
  proton: {
    imapHost: process.env.PROTON_BRIDGE_HOST ?? "proton-bridge",
    imapPort: 143,
    imapSecure: false,
    smtpHost: process.env.PROTON_BRIDGE_HOST ?? "proton-bridge",
    smtpPort: 25,
    smtpSecure: false,
    allowSelfSigned: true,
  },
} satisfies Record<string, Omit<PasswordCredentials, "kind" | "user" | "pass">>;

/** Safe projection: never includes credentials. */
export const accountColumns = {
  id: mailAccounts.id,
  provider: mailAccounts.provider,
  method: mailAccounts.method,
  label: mailAccounts.label,
  address: mailAccounts.address,
  aliases: mailAccounts.aliases,
  displayName: mailAccounts.displayName,
  color: mailAccounts.color,
  signature: mailAccounts.signature,
  isWork: mailAccounts.isWork,
  isSample: mailAccounts.isSample,
  status: mailAccounts.status,
  lastSyncAt: mailAccounts.lastSyncAt,
  lastError: mailAccounts.lastError,
  position: mailAccounts.position,
};

export type MailAccountView = {
  id: number;
  provider: MailProvider;
  method: MailMethod;
  label: string;
  address: string;
  aliases: string[];
  displayName: string | null;
  color: string;
  signature: string | null;
  isWork: boolean;
  isSample: boolean;
  status: string;
  lastSyncAt: Date | null;
  lastError: string | null;
  position: number;
};

export async function listAccounts(): Promise<MailAccountView[]> {
  return db.select(accountColumns).from(mailAccounts).orderBy(asc(mailAccounts.position), asc(mailAccounts.id));
}

/** Import progress / rate-limit pause per account (from sync_state; never the cursor itself). */
export async function syncProgressByAccount(): Promise<Map<number, SyncProgress>> {
  const rows = await db.select({ id: mailAccounts.id, s: mailAccounts.syncState }).from(mailAccounts);
  return new Map(rows.map((r) => [r.id, syncProgress(r.s)]));
}

export async function getAccount(id: number): Promise<MailAccountView | undefined> {
  const [row] = await db.select(accountColumns).from(mailAccounts).where(eq(mailAccounts.id, id));
  return row;
}

/** All my addresses (accounts + aliases), normalized. */
export async function myAddresses(): Promise<Set<string>> {
  const rows = await db.select({ a: mailAccounts.address, al: mailAccounts.aliases }).from(mailAccounts);
  const s = new Set<string>();
  for (const r of rows) {
    s.add(normalizeAddress(r.a));
    for (const x of r.al) s.add(normalizeAddress(x));
  }
  return s;
}

export async function createAccount(input: {
  provider: MailProvider;
  method: MailMethod;
  address: string;
  label?: string;
  displayName?: string | null;
  aliases?: string[];
  credentials: MailCredentials;
  isWork?: boolean;
}): Promise<number> {
  const address = normalizeAddress(input.address);
  const existing = await db.select({ id: mailAccounts.id }).from(mailAccounts).where(eq(mailAccounts.address, address));
  const values = {
    provider: input.provider,
    method: input.method,
    address,
    label: input.label ?? `${PROVIDER_NAMES[input.provider]} · ${address.split("@")[1] ?? address}`,
    displayName: input.displayName ?? null,
    aliases: (input.aliases ?? []).map(normalizeAddress).filter((a) => a !== address),
    credentials: encrypt(JSON.stringify(input.credentials)),
    color: PROVIDER_COLORS[input.provider],
    isWork: input.isWork ?? false,
    status: "ok" as const,
    lastError: null,
  };
  if (existing[0]) {
    // Reconnect: keep history and sync state, replace credentials.
    await db.update(mailAccounts).set(values).where(eq(mailAccounts.id, existing[0].id));
    return existing[0].id;
  }
  const [row] = await db.insert(mailAccounts).values(values).returning({ id: mailAccounts.id });
  return row.id;
}

export async function getCredentials(accountId: number): Promise<MailCredentials | null> {
  const [row] = await db.select({ c: mailAccounts.credentials }).from(mailAccounts).where(eq(mailAccounts.id, accountId));
  if (!row?.c) return null;
  return JSON.parse(decrypt(row.c)) as MailCredentials;
}

export async function saveCredentials(accountId: number, creds: MailCredentials) {
  await db
    .update(mailAccounts)
    .set({ credentials: encrypt(JSON.stringify(creds)) })
    .where(eq(mailAccounts.id, accountId));
}

/** Connector for an account, or null for sample accounts / missing credentials. */
export async function connectorFor(accountId: number): Promise<MailConnector | null> {
  const [acc] = await db.select().from(mailAccounts).where(eq(mailAccounts.id, accountId));
  if (!acc || acc.isSample) return null;
  if (acc.connectionId) {
    // Signed in through Settings › Connections (VITA-153): refresh token lives on the connection,
    // only the access token is cached here.
    const connectionId = acc.connectionId;
    const shared = await sharedTokens(connectionId);
    if (!shared) return null;
    const cache = acc.credentials ? (JSON.parse(decrypt(acc.credentials)) as Partial<OAuthCredentials>) : {};
    const creds: OAuthCredentials = { kind: "oauth", accessToken: cache.accessToken ?? "", expiresAt: cache.expiresAt ?? 0, refreshToken: shared.refreshToken };
    return createConnector(acc, creds, async (c) => {
      if (c.kind !== "oauth") return;
      await saveCredentials(acc.id, { ...c, refreshToken: "" });
      if (c.refreshToken !== shared.refreshToken) await saveRotatedRefreshToken(connectionId, c.refreshToken);
    });
  }
  if (!acc.credentials) return null;
  const creds = JSON.parse(decrypt(acc.credentials)) as MailCredentials;
  return createConnector(acc, creds, (c) => saveCredentials(acc.id, c));
}

export async function updateAccount(
  id: number,
  patch: Partial<{ label: string; signature: string | null; isWork: boolean; aliases: string[]; displayName: string | null; status: "ok" | "paused" }>,
) {
  const set: Record<string, unknown> = { ...patch };
  if (patch.aliases) set.aliases = patch.aliases.map(normalizeAddress);
  await db.update(mailAccounts).set(set).where(eq(mailAccounts.id, id));
}

export async function removeAccount(id: number) {
  await db.delete(mailAccounts).where(eq(mailAccounts.id, id));
}

/* ---------- Connections (VITA-153) ---------- */

/**
 * Link the mail side of a Google / Microsoft connection. Re-uses an account with the same address
 * (history and sync state are kept). The first sync starts in the background.
 */
export async function linkConnection(conn: { id: number; provider: "google" | "microsoft"; email: string; name?: string | null }, access: { accessToken: string; expiresAt: number }) {
  const [linked] = await db.select({ id: mailAccounts.id }).from(mailAccounts).where(eq(mailAccounts.connectionId, conn.id));
  const credentials: OAuthCredentials = { kind: "oauth", accessToken: access.accessToken, refreshToken: "", expiresAt: access.expiresAt };
  const provider = conn.provider === "google" ? "gmail" : "microsoft";
  const method = conn.provider === "google" ? "gmail_api" : "graph";
  if (linked) {
    await db.update(mailAccounts).set({ credentials: encrypt(JSON.stringify(credentials)), status: "ok", lastError: null }).where(eq(mailAccounts.id, linked.id));
    return linked.id;
  }
  const id = await createAccount({ provider, method, address: conn.email, displayName: conn.name ?? null, credentials });
  await db.update(mailAccounts).set({ connectionId: conn.id }).where(eq(mailAccounts.id, id));
  return id;
}

export async function accountsForConnection(connectionId: number) {
  return db.select(accountColumns).from(mailAccounts).where(eq(mailAccounts.connectionId, connectionId));
}

/** Disconnect: `keep` leaves the mail as last synced (paused, no credentials), otherwise deletes it. */
export async function detachAccounts(ids: number[], keep: boolean) {
  if (!ids.length) return;
  if (!keep) return void (await db.delete(mailAccounts).where(inArray(mailAccounts.id, ids)));
  await db
    .update(mailAccounts)
    .set({ connectionId: null, credentials: null, status: "paused", lastError: "Disconnected. Mail is kept as last synced." })
    .where(inArray(mailAccounts.id, ids));
}

export async function markConnectionReconnect(connectionId: number, message: string) {
  await db.update(mailAccounts).set({ status: "needs_auth", lastError: message }).where(eq(mailAccounts.connectionId, connectionId));
}

export async function clearConnectionReconnect(connectionId: number) {
  const rows = await db.select({ id: mailAccounts.id, status: mailAccounts.status }).from(mailAccounts).where(eq(mailAccounts.connectionId, connectionId));
  const ids = rows.filter((r) => r.status === "needs_auth" || r.status === "error").map((r) => r.id);
  if (ids.length) await db.update(mailAccounts).set({ status: "ok", lastError: null }).where(inArray(mailAccounts.id, ids));
}
