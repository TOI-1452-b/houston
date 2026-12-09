// Shared tokens of a Google / Microsoft connection (VITA-153). Calendar and mail accounts that point
// at a connection borrow its refresh token here; access tokens stay cached per account.
// Kept free of calendar / mail imports so both modules can import it without a cycle.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { connections } from "@/db/schema/connections";
import { decrypt, encrypt } from "@/lib/crypto";
import type { ConnectProvider } from "./providers";

export type StoredTokens = { refreshToken: string; accessToken?: string; expiresAt?: number };

export function readTokens(row: { tokens: string | null }): StoredTokens | null {
  if (!row.tokens) return null;
  try {
    const t = JSON.parse(decrypt(row.tokens)) as StoredTokens;
    return t.refreshToken ? t : null;
  } catch {
    return null;
  }
}

export const sealTokens = (t: StoredTokens) => encrypt(JSON.stringify(t));

/** Refresh token + scopes of a connection, or null when it is gone / disconnected. */
export async function sharedTokens(connectionId: number): Promise<{ provider: ConnectProvider; refreshToken: string; scopes: string[] } | null> {
  const [row] = await db.select().from(connections).where(eq(connections.id, connectionId));
  if (!row) return null;
  const t = readTokens(row);
  if (!t) return null;
  return { provider: row.provider, refreshToken: t.refreshToken, scopes: row.scopes };
}

/** Microsoft rotates refresh tokens: a module that refreshed stores the new one on the connection. */
export async function saveRotatedRefreshToken(connectionId: number, refreshToken: string) {
  if (!refreshToken) return;
  const [row] = await db.select().from(connections).where(eq(connections.id, connectionId));
  if (!row) return;
  const t = readTokens(row);
  if (t?.refreshToken === refreshToken) return;
  await db
    .update(connections)
    .set({ tokens: sealTokens({ ...(t ?? {}), refreshToken }) })
    .where(eq(connections.id, connectionId));
}
