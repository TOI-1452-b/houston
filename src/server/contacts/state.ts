// Contact sync bookkeeping in `settings` (not secret): cursors and the last sync status.
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSetting, setSetting } from "@/lib/settings";

export const KEYS = {
  mailCursor: "contacts.sync.mailCursor",
  status: "contacts.sync.status",
  routeCursor: "contacts.route.cursor",
} as const;

export type AddressBookStatus = {
  accountId: number;
  label: string;
  provider: string;
  status: "ok" | "no_scope" | "unsupported" | "error";
  entries?: number;
  error?: string;
  at: string;
};

export type SyncStatus = {
  lastMailSyncAt?: string | null;
  lastAddressBookSyncAt?: string | null;
  addressBooks?: AddressBookStatus[];
};

export const getSyncStatusRaw = () => getSetting<SyncStatus>(KEYS.status, {});

export async function patchSyncStatus(patch: Partial<SyncStatus>) {
  const cur = await getSyncStatusRaw();
  await setSetting(KEYS.status, { ...cur, ...patch });
}

/**
 * Optimistic compare-and-set of a numeric cursor: moves `key` from `from` to `to` only if nobody
 * else moved it first. The worker and a manual "Sync now" never claim the same range twice.
 */
export async function casCursor(key: string, from: number, to: number): Promise<boolean> {
  if (from === 0) {
    const ins = await db.execute(
      sql`insert into settings (key, value, secret) values (${key}, ${JSON.stringify(to)}::jsonb, false) on conflict (key) do nothing returning key`,
    );
    if (ins.length) return true;
  }
  const rows = await db.execute(
    sql`update settings set value = ${JSON.stringify(to)}::jsonb, updated_at = now()
        where key = ${key} and value = ${JSON.stringify(from)}::jsonb returning key`,
  );
  return rows.length > 0;
}

export async function readCursor(key: string): Promise<number | null> {
  const v = await getSetting<number | null>(key, null);
  return v == null ? null : Number(v);
}
