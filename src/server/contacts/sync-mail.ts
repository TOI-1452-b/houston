// Contacts from synced mail: the senders of received mail and the recipients of mail I sent.
// Incremental over mail_messages.id; the cursor moves by compare-and-set before a batch is counted.
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { contactSources } from "@/db/schema/contacts";
import { mailMessages, type MailAddress, type MailFolder } from "@/db/schema/mail";
import { myAddresses } from "@/server/mail/accounts";
import { ensureContact } from "@/server/mail/ingest";
import { participantsOf } from "./participants";
import { KEYS, casCursor, patchSyncStatus, readCursor } from "./state";

const BATCH = 1000;

type Agg = { accountId: number; address: string; name: string | null; kind: "person" | "list" | "noreply"; received: number; sent: number; last: Date };

/** One batch. Returns how many mails were looked at (0 = up to date). */
export async function syncMailContactsBatch(): Promise<{ scanned: number; contacts: number; more: boolean }> {
  const cursor = (await readCursor(KEYS.mailCursor)) ?? 0;
  const rows = await db
    .select({
      id: mailMessages.id,
      accountId: mailMessages.accountId,
      fromMe: mailMessages.fromMe,
      folder: mailMessages.folder,
      fromAddress: mailMessages.fromAddress,
      fromName: mailMessages.fromName,
      isNoreply: mailMessages.isNoreply,
      listId: mailMessages.listId,
      to: mailMessages.to,
      cc: mailMessages.cc,
      date: mailMessages.date,
    })
    .from(mailMessages)
    .where(sql`${mailMessages.id} > ${cursor}`)
    .orderBy(mailMessages.id)
    .limit(BATCH);
  if (!rows.length) return { scanned: 0, contacts: 0, more: false };
  const to = rows[rows.length - 1].id;
  // Somebody else (worker / "Sync now") claimed this range first: let them count it.
  if (!(await casCursor(KEYS.mailCursor, cursor, to))) return { scanned: 0, contacts: 0, more: true };

  const mine = await myAddresses();
  const agg = new Map<string, Agg>();
  for (const m of rows) {
    for (const p of participantsOf({ ...m, folder: m.folder as MailFolder, to: m.to as MailAddress[], cc: m.cc as MailAddress[] }, mine)) {
      const k = `${m.accountId}|${p.address}`;
      const cur = agg.get(k) ?? { accountId: m.accountId, address: p.address, name: null, kind: p.kind, received: 0, sent: 0, last: m.date };
      if (p.direction === "received") cur.received++;
      else cur.sent++;
      if (m.date >= cur.last) {
        cur.last = m.date;
        if (p.name) cur.name = p.name;
      } else if (!cur.name && p.name) cur.name = p.name;
      agg.set(k, cur);
    }
  }
  for (const a of agg.values()) {
    const contactId = await ensureContact(a.address, a.name, a.kind);
    await db
      .insert(contactSources)
      .values({
        contactId,
        accountId: a.accountId,
        kind: "mail",
        remoteId: a.address,
        address: a.address,
        name: a.name,
        receivedCount: a.received,
        sentCount: a.sent,
        lastSeenAt: a.last,
      })
      .onConflictDoUpdate({
        target: [contactSources.accountId, contactSources.kind, contactSources.remoteId],
        set: {
          contactId,
          receivedCount: sql`${contactSources.receivedCount} + ${a.received}`,
          sentCount: sql`${contactSources.sentCount} + ${a.sent}`,
          lastSeenAt: sql`greatest(${contactSources.lastSeenAt}, ${a.last.toISOString()}::timestamptz)`,
          name: sql`coalesce(${a.name}, ${contactSources.name})`,
          updatedAt: new Date(),
        },
      });
  }
  return { scanned: rows.length, contacts: agg.size, more: rows.length === BATCH };
}

/** Syncs until up to date (or `maxBatches`). `full` recounts everything from the first mail. */
export async function syncMailContacts(opts: { full?: boolean; maxBatches?: number } = {}) {
  if (opts.full) {
    await db.transaction(async (tx) => {
      await tx.delete(contactSources).where(sql`${contactSources.kind} = 'mail'`);
      await tx.execute(sql`delete from settings where key = ${KEYS.mailCursor}`);
    });
  }
  let scanned = 0;
  let contacts = 0;
  let more = false;
  for (let i = 0; i < (opts.maxBatches ?? 50); i++) {
    const r = await syncMailContactsBatch();
    scanned += r.scanned;
    contacts += r.contacts;
    more = r.more;
    if (!r.more) break;
  }
  await patchSyncStatus({ lastMailSyncAt: new Date().toISOString() });
  return { scanned, contacts, more };
}
