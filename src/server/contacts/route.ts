// Routes mail from contacts assigned to a project into the project's inbound channel.
// A reference only: the mail stays in the inbox untouched (folder, read state, boxes).
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSetting, setSetting } from "@/lib/settings";
import { addInboundItems, type InboundItemInput } from "@/server/projects/inbound";
import { KEYS } from "./state";

const DAY = 86_400_000;
/** Re-check this many mail ids behind the cursor (late classification, merges). Duplicates are harmless. */
export const ROUTE_LOOKBACK_IDS = 500;
const ROUTE_BATCH_IDS = 5000;
/** Mail at most this old arrives unread; older mail that only syncs now keeps the mail's read state. */
export const FRESH_DAYS = 2;
/** Mail more than this many days older than the assignment is not routed. */
export const ASSIGN_HORIZON_DAYS = 30;

type Row = {
  id: number;
  thread_id: number | null;
  subject: string;
  snippet: string;
  from_name: string | null;
  from_address: string;
  date: string | Date;
  seen: boolean;
  project_id: number;
  contact_id: number;
};

export const mailLink = (threadId: number | null) => (threadId ? `/mail?thread=${threadId}` : "/mail?box=focus");

/** Mail that counts as "from outside": not mine, not spam / trash / drafts / sent. */
const ROUTABLE = sql`not m.from_me and not m.pending and m.folder not in ('spam', 'trash', 'drafts', 'sent')`;

function toItem(r: Row, readAt: Date | null): InboundItemInput {
  return {
    projectId: Number(r.project_id),
    source: "mail",
    sourceRef: String(r.id),
    contactId: Number(r.contact_id),
    title: r.subject?.trim() || "(no subject)",
    snippet: r.snippet || null,
    actorName: r.from_name,
    actorAddress: r.from_address,
    link: mailLink(r.thread_id == null ? null : Number(r.thread_id)),
    occurredAt: new Date(r.date),
    readAt,
  };
}

/**
 * One routing pass (worker: every 30 s). The first run only remembers where mail currently ends;
 * mail from before an assignment comes in through the assignment's backfill instead.
 */
export async function routeMail(now = new Date()) {
  const [{ max }] = (await db.execute(sql`select coalesce(max(id), 0)::int as max from mail_messages`)) as unknown as { max: number }[];
  const cursor = await getSetting<number | null>(KEYS.routeCursor, null);
  if (cursor == null) {
    await setSetting(KEYS.routeCursor, max);
    return { first: true, added: 0 };
  }
  const from = Math.max(0, Number(cursor) - ROUTE_LOOKBACK_IDS);
  const to = Math.min(max, Number(cursor) + ROUTE_BATCH_IDS);
  if (to <= from) return { first: false, added: 0 };
  const rows = (await db.execute(sql`
    select m.id, m.thread_id, m.subject, m.snippet, m.from_name, m.from_address, m.date, m.seen, cp.project_id, cp.contact_id
    from mail_messages m
    join mail_contact_addresses a on a.address = m.from_address
    join contact_projects cp on cp.contact_id = a.contact_id
    join projects p on p.id = cp.project_id and p.archived_at is null
    where m.id > ${from} and m.id <= ${to} and ${ROUTABLE}
      and m.date >= cp.created_at - make_interval(days => ${ASSIGN_HORIZON_DAYS})
  `)) as unknown as Row[];
  const fresh = now.getTime() - FRESH_DAYS * DAY;
  const items = rows.map((r) => toItem(r, new Date(r.date).getTime() >= fresh ? null : r.seen ? now : null));
  const added = await addInboundItems(items);
  if (to !== Number(cursor)) await setSetting(KEYS.routeCursor, to);
  return { first: false, added: added.length, more: to < max };
}

/** Pulls in a contact's recent mail when it is assigned to a project. Read mail arrives read. */
export async function backfillContactMail(contactId: number, projectId: number, days: number, now = new Date()) {
  if (days <= 0) return 0;
  const since = new Date(now.getTime() - days * DAY);
  const rows = (await db.execute(sql`
    select m.id, m.thread_id, m.subject, m.snippet, m.from_name, m.from_address, m.date, m.seen, ${projectId}::int as project_id, a.contact_id
    from mail_messages m
    join mail_contact_addresses a on a.address = m.from_address
    where a.contact_id = ${contactId} and m.date >= ${since.toISOString()}::timestamptz and ${ROUTABLE}
    order by m.date desc
    limit 2000
  `)) as unknown as Row[];
  const added = await addInboundItems(rows.map((r) => toItem(r, r.seen ? now : null)));
  return added.length;
}

/** Deletes inbound items whose mail no longer exists. */
export async function cleanupMailInbound() {
  const rows = await db.execute(sql`
    delete from project_inbound_items i
    where i.source = 'mail' and not exists (select 1 from mail_messages m where m.id::text = i.source_ref)
    returning i.id
  `);
  return rows.length;
}
