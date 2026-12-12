import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, mailBoxes, mailBoxMemberships, mailContacts, mailMessages, mailOutbox, mailThreads, type MailFolder } from "@/db/schema/mail";
import { ensureDefaultBoxes } from "./context";
import { hasSearchableText, likeEsc, parseMailQuery, type MailQuery } from "./query";

export { hasSearchableText, likeEsc };
import { getMailSettings, type MailSettings } from "./settings";
import { syncProgress, type SyncProgress } from "./sync-progress";

export type MailSort = "newest" | "oldest_unanswered" | "importance" | "sender";
export type MailFilters = { unread?: boolean; toMe?: boolean; attachments?: boolean; vip?: boolean };

export type ListParams = {
  /** focus | waiting | newsletters | receipts | everything | <box id> */
  box?: string | null;
  account?: number | null;
  folder?: MailFolder | null;
  filters?: MailFilters;
  sort?: MailSort;
  q?: string | null;
  offset?: number;
  limit?: number;
};

export type MailRow = {
  threadId: number;
  messageId: number;
  accountId: number;
  fromName: string;
  fromAddress: string;
  fromMe: boolean;
  to: { address: string; name?: string }[];
  subject: string;
  snippet: string;
  date: string;
  unread: number;
  count: number;
  flagged: boolean;
  hasAttachments: boolean;
  tag: string | null;
  tagAi: boolean;
  conversationId: number | null;
};

const SYSTEM_BOXES = ["everything"] as const;

/** SQL predicate for the personal filter ("only mail to me personally"). */
export function personalSql(s: MailSettings["personalFilter"]): SQL {
  const parts: SQL[] = [];
  if (s.toMe) parts.push(s.notOnlyCc ? sql`m.to_me` : sql`(m.to_me or m.cc_me)`);
  if (s.notOnlyCc) parts.push(sql`(m.to_me or not m.cc_me)`);
  if (s.noLists) parts.push(sql`(m.list_id is null and m.list_unsubscribe is null)`);
  if (s.noNoreply) parts.push(sql`not m.is_noreply`);
  const core = parts.length ? sql.join(parts, sql` and `) : sql`true`;
  const vip = s.vipAlways ? sql` or coalesce(c.vip, false)` : sql``;
  return sql`(m.from_me or (${core})${vip})`;
}

/** Mail sent only to my own addresses (test and verification mail to myself): nobody owes me a reply. */
const toOthersSql = sql`exists (
  select 1 from jsonb_array_elements(m."to" || m.cc) r
  where lower(r->>'address') not in (select lower(a.address) from mail_accounts a union select lower(x) from mail_accounts a, unnest(a.aliases) x)
)`;

/**
 * "Waiting for reply": my message is still the newest visible one in its thread (nobody answered
 * since the rule matched) and it went to someone other than me.
 */
export const stillWaitingSql = sql`(not exists (
  select 1 from mail_messages y
  where y.thread_id = m.thread_id and y.id <> m.id and y.folder not in ('drafts', 'trash', 'spam')
    and (y.date > m.date or (y.date = m.date and y.id > m.id))
) and ${toOthersSql})`;

export function tsQuerySql(text: string): SQL | null {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}@._-]+/u)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((w) => w.length > 0)
    .slice(0, 8);
  if (!words.length) return null;
  const prefix = words.map((w) => `${w}:*`).join(" & ");
  return sql`(m.search @@ to_tsquery('simple', ${prefix}) or m.search @@ plainto_tsquery('english', ${text}) or m.search @@ plainto_tsquery('german', ${text}))`;
}

async function resolveBox(box: string | null | undefined): Promise<{ id: number; kind: "smart" | "prompt"; key: string | null; name: string } | null> {
  if (!box || (SYSTEM_BOXES as readonly string[]).includes(box)) return null;
  const where = /^\d+$/.test(box) ? eq(mailBoxes.id, Number(box)) : eq(mailBoxes.key, box);
  const [b] = await db.select({ id: mailBoxes.id, kind: mailBoxes.kind, key: mailBoxes.key, name: mailBoxes.name }).from(mailBoxes).where(where);
  return b ?? null;
}

/** WHERE clause for a list request (shared by list, counts and MCP). */
async function whereFor(p: ListParams, settings: MailSettings, query: MailQuery | null): Promise<SQL> {
  const conds: SQL[] = [];
  const searching = !!query && (query.text || query.from.length || query.to.length || query.hasAttachment || query.before || query.after || query.unread || query.flagged);
  const boxName = query?.box ?? p.box ?? (p.folder || p.account || searching ? null : "focus");
  const box = await resolveBox(boxName);
  const accountId =
    p.account ??
    (query?.account
      ? ((
          await db
            .select({ id: mailAccounts.id })
            .from(mailAccounts)
            .where(sql`${mailAccounts.label} ilike ${likeEsc(query.account)} or ${mailAccounts.address} ilike ${likeEsc(query.account)} or ${mailAccounts.provider} ilike ${likeEsc(query.account)}`)
        )[0]?.id ?? -1)
      : null);

  if (p.folder) conds.push(sql`m.folder = ${p.folder}`);
  else if (box) {
    conds.push(sql`exists (select 1 from mail_box_memberships b where b.message_id = m.id and b.box_id = ${box.id} and not b.rejected)`);
    conds.push(sql`m.folder in ('inbox', 'sent')`);
    if (box.key === "waiting") conds.push(stillWaitingSql);
    if (settings.personalFilter.enabled && box.key !== "waiting" && box.key !== "newsletters" && box.key !== "receipts") conds.push(personalSql(settings.personalFilter));
  } else if (searching && !query?.box) conds.push(sql`m.folder not in ('trash', 'spam', 'drafts')`);
  else conds.push(sql`m.folder = 'inbox'`);

  if (accountId) conds.push(sql`m.account_id = ${accountId}`);

  const f = p.filters ?? {};
  if (f.unread || query?.unread) conds.push(sql`not m.seen`);
  if (f.toMe) conds.push(sql`m.to_me`);
  if (f.attachments || query?.hasAttachment) conds.push(sql`m.has_attachments`);
  if (f.vip) conds.push(sql`coalesce(c.vip, false)`);
  if (query?.flagged) conds.push(sql`m.flagged`);
  if (query) {
    for (const x of query.from) conds.push(sql`(m.from_address ilike ${likeEsc(x)} or m.from_name ilike ${likeEsc(x)})`);
    for (const x of query.to) conds.push(sql`(m."to"::text ilike ${likeEsc(x)} or m.cc::text ilike ${likeEsc(x)})`);
    if (query.before) conds.push(sql`m.date < ${query.before.toISOString()}`);
    if (query.after) conds.push(sql`m.date >= ${query.after.toISOString()}`);
    if (query.text) {
      // Words go through full-text search; text without letters or digits (`%%`, `''`) is matched
      // literally in subject and snippet instead of being dropped (which matched everything).
      const ts = tsQuerySql(query.text);
      conds.push(ts ?? sql`(m.subject ilike ${likeEsc(query.text)} or m.snippet ilike ${likeEsc(query.text)})`);
    }
  }
  return conds.length ? sql.join(conds, sql` and `) : sql`true`;
}

function orderFor(sort: MailSort): SQL {
  switch (sort) {
    case "oldest_unanswered":
      return sql`(case when not t.from_me and not t.answered then 0 else 1 end), t.date asc`;
    case "importance":
      return sql`t.importance desc, t.date desc`;
    case "sender":
      return sql`lower(coalesce(nullif(t.from_name, ''), t.from_address)) asc, t.date desc`;
    default:
      return sql`t.date desc`;
  }
}

export async function listMail(p: ListParams): Promise<{ rows: MailRow[]; total: number; title: string; boxKey: string | null }> {
  await ensureDefaultBoxes();
  const settings = await getMailSettings();
  const query = p.q ? parseMailQuery(p.q) : null;
  const where = await whereFor(p, settings, query);
  const limit = Math.min(p.limit ?? 200, 2000);
  const offset = p.offset ?? 0;
  const sort = p.sort ?? settings.defaultSort;

  const rows = (await db.execute(sql`
    with matched as (
      select distinct on (m.thread_id)
        m.id, m.thread_id, m.account_id, m.from_name, m.from_address, m.from_me, m."to", m.subject, m.snippet, m.date,
        m.flagged, m.has_attachments, m.answered, m.to_me, m.cc_me, m.is_noreply, m.list_id, m.list_unsubscribe, m.conversation_id,
        (case when coalesce(c.vip, false) then 100 else 0 end) + (case when m.flagged then 60 else 0 end)
          + (case when m.to_me then 30 else 0 end) + (case when not m.seen then 15 else 0 end)
          - (case when m.list_id is not null or m.list_unsubscribe is not null then 60 else 0 end)
          - (case when m.is_noreply then 40 else 0 end)
          + (case when exists (select 1 from mail_box_memberships b where b.message_id = m.id and b.source = 'ai' and not b.rejected) then 25 else 0 end)
          as importance
      from mail_messages m
      left join mail_contacts c on c.id = m.from_contact_id
      where ${where}
      order by m.thread_id, m.date desc, m.id desc
    )
    select t.*, count(*) over () as total,
      (select count(*) from mail_messages x where x.thread_id = t.thread_id and not x.seen and x.folder = 'inbox')::int as unread,
      th.message_count as cnt
    from matched t
    join mail_threads th on th.id = t.thread_id
    order by ${orderFor(sort)}
    limit ${limit} offset ${offset}
  `)) as unknown as Record<string, unknown>[];

  const ids = rows.map((r) => Number(r.id));
  const tags = await tagsFor(ids, settings.promptBoxesEnabled);
  const out: MailRow[] = rows.map((r) => {
    const id = Number(r.id);
    const t = tags.get(id);
    const fallback = r.is_noreply ? "Notification" : r.list_id || r.list_unsubscribe ? "Newsletter" : r.from_me ? "Sent" : r.to_me ? "To me" : r.cc_me ? "CC" : null;
    return {
      threadId: Number(r.thread_id),
      messageId: id,
      accountId: Number(r.account_id),
      fromName: String(r.from_name ?? ""),
      fromAddress: String(r.from_address ?? ""),
      fromMe: !!r.from_me,
      to: (r.to as MailRow["to"]) ?? [],
      subject: String(r.subject ?? ""),
      snippet: String(r.snippet ?? ""),
      date: new Date(r.date as string).toISOString(),
      unread: Number(r.unread ?? 0),
      count: Number(r.cnt ?? 1),
      flagged: !!r.flagged,
      hasAttachments: !!r.has_attachments,
      tag: t?.tag ?? fallback,
      tagAi: t?.ai ?? false,
      conversationId: r.conversation_id == null ? null : Number(r.conversation_id),
    };
  });
  return { rows: out, total: Number(rows[0]?.total ?? 0), title: await titleFor(p, query), boxKey: p.box ?? null };
}

async function tagsFor(ids: number[], promptOn: boolean) {
  const map = new Map<number, { tag: string; ai: boolean }>();
  if (!ids.length) return map;
  const rows = await db
    .select({ messageId: mailBoxMemberships.messageId, source: mailBoxMemberships.source, name: mailBoxes.name, key: mailBoxes.key, kind: mailBoxes.kind })
    .from(mailBoxMemberships)
    .innerJoin(mailBoxes, eq(mailBoxes.id, mailBoxMemberships.boxId))
    .where(and(inArray(mailBoxMemberships.messageId, ids), eq(mailBoxMemberships.rejected, false)));
  for (const r of rows) {
    if (r.kind === "prompt") {
      if (promptOn) map.set(r.messageId, { tag: `✦ ${r.name}`, ai: true });
      continue;
    }
    if (map.get(r.messageId)?.ai) continue;
    if (r.key === "receipts") map.set(r.messageId, { tag: "Receipt", ai: false });
    else if (r.key === "newsletters" && !map.has(r.messageId)) map.set(r.messageId, { tag: "Newsletter", ai: false });
  }
  return map;
}

async function titleFor(p: ListParams, q: MailQuery | null): Promise<string> {
  if (q && (q.text || q.from.length || q.to.length)) return "Search";
  if (p.folder) return p.folder[0].toUpperCase() + p.folder.slice(1);
  if (p.account) {
    const [a] = await db.select({ address: mailAccounts.address }).from(mailAccounts).where(eq(mailAccounts.id, p.account));
    return a?.address ?? "Account";
  }
  if (p.box === "everything") return "Everything";
  const b = await resolveBox(p.box ?? "focus");
  return b?.name ?? "Focus";
}

/* ---------- Counts for the left column ---------- */

/** `count`: unread threads (waiting: threads waiting for a reply). `total`: threads in the box, read or not. */
export type BoxCount = { id: number | null; key: string; name: string; icon: string; kind: "smart" | "prompt" | "system"; count: number; total: number };

export async function boxCounts(): Promise<{
  boxes: BoxCount[];
  accounts: { id: number; label: string; address: string; color: string; unread: number; status: string; provider: string; progress: SyncProgress }[];
  drafts: number;
  personalFilter: boolean;
}> {
  await ensureDefaultBoxes();
  const settings = await getMailSettings();
  const personal = settings.personalFilter.enabled ? personalSql(settings.personalFilter) : sql`true`;
  const boxes = await db.select().from(mailBoxes).where(eq(mailBoxes.enabled, true)).orderBy(asc(mailBoxes.position), asc(mailBoxes.id));
  const shown = boxes.filter((b) => b.kind === "smart" || settings.promptBoxesEnabled);

  // Counts are threads (distinct thread ids), never messages: "5 unread" means 5 bold rows.
  const perBox = (await db.execute(sql`
    select b.box_id,
      count(distinct m.thread_id) filter (where not m.seen and m.folder = 'inbox' and (bx.key in ('waiting','newsletters','receipts') or ${personal}))::int as unread,
      count(distinct m.thread_id) filter (where bx.key = 'waiting' and ${stillWaitingSql})::int as waiting,
      count(distinct m.thread_id) filter (where bx.key in ('waiting','newsletters','receipts') or ${personal})::int as total
    from mail_box_memberships b
    join mail_boxes bx on bx.id = b.box_id
    join mail_messages m on m.id = b.message_id
    left join mail_contacts c on c.id = m.from_contact_id
    where not b.rejected and m.folder in ('inbox', 'sent')
    group by b.box_id
  `)) as unknown as { box_id: number; unread: number; waiting: number; total: number }[];
  const countMap = new Map(perBox.map((r) => [Number(r.box_id), r]));

  const [everything] = (await db.execute(sql`select count(distinct m.thread_id)::int as n, (select count(distinct x.thread_id)::int from mail_messages x where x.folder = 'inbox') as total from mail_messages m where m.folder = 'inbox' and not m.seen`)) as unknown as { n: number; total: number }[];
  const accRows = (await db.execute(sql`
    select a.id, a.label, a.address, a.color, a.status, a.provider, a.sync_state,
      (select count(distinct m.thread_id) from mail_messages m where m.account_id = a.id and m.folder = 'inbox' and not m.seen)::int as unread
    from mail_accounts a order by a.position, a.id
  `)) as unknown as { id: number; label: string; address: string; color: string; unread: number; status: string; provider: string; sync_state: Record<string, unknown> | null }[];
  const [drafts] = (await db.execute(sql`select count(distinct thread_id)::int as n from mail_messages where folder = 'drafts'`)) as unknown as { n: number }[];

  const list: BoxCount[] = [];
  for (const b of shown) {
    const c = countMap.get(b.id);
    list.push({
      id: b.id,
      key: b.key ?? String(b.id),
      name: b.name,
      icon: b.kind === "prompt" ? "✦" : b.icon,
      kind: b.kind,
      count: b.key === "waiting" ? (c?.waiting ?? 0) : (c?.unread ?? 0),
      total: b.key === "waiting" ? (c?.waiting ?? 0) : (c?.total ?? 0),
    });
  }
  list.push({ id: null, key: "everything", name: "Everything", icon: "◌", kind: "system", count: everything?.n ?? 0, total: Number(everything?.total ?? 0) });
  return {
    boxes: list,
    accounts: accRows.map(({ sync_state, ...a }) => ({ ...a, id: Number(a.id), unread: Number(a.unread), progress: syncProgress(sync_state) })),
    drafts: drafts?.n ?? 0,
    personalFilter: settings.personalFilter.enabled,
  };
}

/* ---------- Thread ---------- */

export async function getThread(threadId: number) {
  const [thread] = await db.select().from(mailThreads).where(eq(mailThreads.id, threadId));
  if (!thread) return null;
  // Trashed messages stay hidden, unless the whole thread is in Trash (opened from the Trash folder).
  const [{ live }] = (await db.execute(sql`select count(*)::int as live from mail_messages where thread_id = ${threadId} and folder <> 'trash'`)) as unknown as { live: number }[];
  const messages = await db
    .select({
      id: mailMessages.id,
      accountId: mailMessages.accountId,
      folder: mailMessages.folder,
      messageIdHeader: mailMessages.messageIdHeader,
      references: mailMessages.references,
      fromAddress: mailMessages.fromAddress,
      fromName: mailMessages.fromName,
      fromMe: mailMessages.fromMe,
      to: mailMessages.to,
      cc: mailMessages.cc,
      bcc: mailMessages.bcc,
      replyTo: mailMessages.replyTo,
      date: mailMessages.date,
      subject: mailMessages.subject,
      text: mailMessages.text,
      html: mailMessages.html,
      quotedFrom: mailMessages.quotedFrom,
      signatureFrom: mailMessages.signatureFrom,
      hasRemoteImages: mailMessages.hasRemoteImages,
      seen: mailMessages.seen,
      flagged: mailMessages.flagged,
      attachments: mailMessages.attachments,
      pending: mailMessages.pending,
      sentBy: mailMessages.sentBy,
      avatarColor: mailContacts.avatarColor,
      contactName: mailContacts.name,
    })
    .from(mailMessages)
    .leftJoin(mailContacts, eq(mailContacts.id, mailMessages.fromContactId))
    .where(and(eq(mailMessages.threadId, threadId), Number(live) > 0 ? sql`${mailMessages.folder} <> 'trash'` : sql`true`))
    .orderBy(asc(mailMessages.date), asc(mailMessages.id));
  const [account] = await db
    .select({ id: mailAccounts.id, label: mailAccounts.label, address: mailAccounts.address, color: mailAccounts.color })
    .from(mailAccounts)
    .where(eq(mailAccounts.id, thread.accountId));
  const ids = messages.map((m) => m.id);
  const boxes = ids.length
    ? await db
        .selectDistinct({ id: mailBoxes.id, name: mailBoxes.name, kind: mailBoxes.kind, key: mailBoxes.key, reason: mailBoxMemberships.reason, source: mailBoxMemberships.source })
        .from(mailBoxMemberships)
        .innerJoin(mailBoxes, eq(mailBoxes.id, mailBoxMemberships.boxId))
        .where(and(inArray(mailBoxMemberships.messageId, ids), eq(mailBoxMemberships.rejected, false)))
    : [];
  const seenBox = new Set<number>();
  const draftIds = messages.filter((m) => m.folder === "drafts").map((m) => m.id);
  const drafts = draftIds.length
    ? await db
        .select({ id: mailOutbox.id, messageId: mailOutbox.localMessageId })
        .from(mailOutbox)
        .where(and(eq(mailOutbox.kind, "draft"), inArray(mailOutbox.localMessageId, draftIds), sql`${mailOutbox.status} <> 'cancelled'`))
    : [];
  const draftFor = new Map(drafts.map((d) => [d.messageId, d.id]));
  return {
    thread,
    account,
    messages: messages.map((m) => ({ ...m, draftId: draftFor.get(m.id) ?? null })),
    boxes: boxes.filter((b) => (seenBox.has(b.id) ? false : (seenBox.add(b.id), true))),
  };
}

export type ThreadView = NonNullable<Awaited<ReturnType<typeof getThread>>>;
