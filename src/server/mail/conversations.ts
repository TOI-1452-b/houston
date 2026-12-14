import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  mailAccounts,
  mailContactAddresses,
  mailContacts,
  mailConversations,
  mailMessages,
  mailThreads,
} from "@/db/schema/mail";
import { avatarColorFor, displayName, normalizeAddress } from "./addresses";
import { loadContext } from "./context";
import { conversationForThread } from "./ingest";
import { likeEsc, personalSql, tsQuerySql } from "./list";
import { newText } from "./quotes";
import { getMailSettings } from "./settings";

export type ConvFilters = { peopleOnly?: boolean; unread?: boolean; waiting?: boolean; q?: string | null; limit?: number };

export type ConvRow = {
  id: number;
  kind: "person" | "list" | "group";
  title: string;
  pinned: boolean;
  contactId: number | null;
  avatarColor: string;
  participants: { name: string; color: string }[];
  lastText: string;
  lastFromMe: boolean;
  lastAt: string;
  accountId: number;
  unread: number;
  waitingOnMe: boolean;
};

export async function listConversations(f: ConvFilters = {}): Promise<ConvRow[]> {
  const settings = await getMailSettings();
  const conds: SQL[] = [sql`lm.id is not null`];
  if (f.peopleOnly) {
    // People only: no lists, no no-reply senders, and no automated senders (receipts,
    // notifications) unless I've written to them myself.
    conds.push(sql`cv.kind <> 'list' and coalesce(ct.kind, 'person') = 'person'`);
    conds.push(sql`(exists (select 1 from mail_messages m where m.conversation_id = cv.id and m.from_me and m.folder <> 'drafts')
      or not exists (
        select 1 from mail_messages m where m.conversation_id = cv.id and not m.from_me and (
          m.is_noreply or m.list_id is not null or m.list_unsubscribe is not null
          or exists (select 1 from mail_box_memberships b join mail_boxes bx on bx.id = b.box_id where b.message_id = m.id and bx.key in ('receipts', 'newsletters') and not b.rejected)
        )
      ))`);
  }
  if (f.unread) conds.push(sql`unread.n > 0`);
  if (f.waiting) conds.push(sql`not lm.from_me and lm.folder = 'inbox' and not lm.answered`);
  if (settings.personalFilter.enabled) {
    conds.push(sql`exists (select 1 from mail_messages m left join mail_contacts c on c.id = m.from_contact_id where m.conversation_id = cv.id and m.folder in ('inbox','sent','archive') and ${personalSql(settings.personalFilter)})`);
  }
  if (f.q?.trim()) {
    const q = f.q.trim();
    const ts = tsQuerySql(q);
    conds.push(
      sql`(cv.title ilike ${likeEsc(q)} or exists (select 1 from mail_contact_addresses a where a.contact_id = cv.contact_id and a.address ilike ${likeEsc(q)})${ts ? sql` or exists (select 1 from mail_messages m where m.conversation_id = cv.id and ${ts})` : sql``})`,
    );
  }
  const rows = (await db.execute(sql`
    select cv.id, cv.kind, cv.title, cv.pinned, cv.contact_id, cv.participant_ids, ct.avatar_color, ct.kind as contact_kind,
      lm.snippet, lm.from_me, lm.date, lm.account_id, lm.folder, lm.answered, unread.n as unread
    from mail_conversations cv
    left join mail_contacts ct on ct.id = cv.contact_id
    left join lateral (
      select m.id, m.snippet, m.from_me, m.date, m.account_id, m.folder, m.answered from mail_messages m
      where m.conversation_id = cv.id and m.folder not in ('trash', 'spam', 'drafts')
      order by m.date desc limit 1
    ) lm on true
    left join lateral (
      select count(*)::int as n from mail_messages m where m.conversation_id = cv.id and not m.seen and m.folder = 'inbox'
    ) unread on true
    where ${sql.join(conds, sql` and `)}
    order by cv.pinned desc, lm.date desc nulls last
    limit ${f.limit ?? 300}
  `)) as unknown as Record<string, unknown>[];

  const partIds = [...new Set(rows.flatMap((r) => (r.kind === "group" ? ((r.participant_ids as number[]) ?? []) : [])))];
  const parts = partIds.length
    ? await db.select({ id: mailContacts.id, name: mailContacts.name, color: mailContacts.avatarColor }).from(mailContacts).where(inArray(mailContacts.id, partIds))
    : [];
  const partMap = new Map(parts.map((p) => [p.id, p]));
  return rows.map((r) => ({
    id: Number(r.id),
    kind: r.kind as ConvRow["kind"],
    title: String(r.title),
    pinned: !!r.pinned,
    contactId: r.contact_id == null ? null : Number(r.contact_id),
    avatarColor: String(r.avatar_color ?? avatarColorFor(String(r.title))),
    participants: ((r.participant_ids as number[]) ?? [])
      .map((id) => partMap.get(id))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .slice(0, 3)
      .map((p) => ({ name: p.name ?? "?", color: p.color })),
    lastText: (r.from_me ? "You: " : "") + String(r.snippet ?? ""),
    lastFromMe: !!r.from_me,
    lastAt: new Date(r.date as string).toISOString(),
    accountId: Number(r.account_id),
    unread: Number(r.unread ?? 0),
    waitingOnMe: !r.from_me && r.folder === "inbox" && !r.answered,
  }));
}

export async function getConversation(id: number) {
  const [conv] = await db.select().from(mailConversations).where(eq(mailConversations.id, id));
  if (!conv) return null;
  const msgs = await db
    .select({
      id: mailMessages.id,
      threadId: mailMessages.threadId,
      accountId: mailMessages.accountId,
      fromMe: mailMessages.fromMe,
      fromName: mailMessages.fromName,
      fromAddress: mailMessages.fromAddress,
      to: mailMessages.to,
      cc: mailMessages.cc,
      date: mailMessages.date,
      subject: mailMessages.subject,
      text: mailMessages.text,
      quotedFrom: mailMessages.quotedFrom,
      signatureFrom: mailMessages.signatureFrom,
      attachments: mailMessages.attachments,
      seen: mailMessages.seen,
      folder: mailMessages.folder,
      pending: mailMessages.pending,
      sentBy: mailMessages.sentBy,
      avatarColor: mailContacts.avatarColor,
    })
    .from(mailMessages)
    .leftJoin(mailContacts, eq(mailContacts.id, mailMessages.fromContactId))
    .where(and(eq(mailMessages.conversationId, id), sql`${mailMessages.folder} not in ('trash', 'spam', 'drafts')`))
    .orderBy(asc(mailMessages.date), asc(mailMessages.id))
    .limit(1000);
  const threadIds = [...new Set(msgs.map((m) => m.threadId).filter((t): t is number => t != null))];
  const threads = threadIds.length
    ? await db
        .select({ id: mailThreads.id, subject: mailThreads.subject, lastMessageAt: mailThreads.lastMessageAt, accountId: mailThreads.accountId, messageCount: mailThreads.messageCount })
        .from(mailThreads)
        .where(inArray(mailThreads.id, threadIds))
        .orderBy(desc(mailThreads.lastMessageAt))
    : [];
  const contactIds = conv.participantIds.length ? conv.participantIds : conv.contactId ? [conv.contactId] : [];
  const contacts = contactIds.length
    ? await db.select().from(mailContacts).where(inArray(mailContacts.id, contactIds))
    : [];
  const addresses = contactIds.length
    ? await db.select().from(mailContactAddresses).where(inArray(mailContactAddresses.contactId, contactIds))
    : [];
  const accountIds = [...new Set(msgs.map((m) => m.accountId))];
  const accounts = accountIds.length
    ? await db.select({ id: mailAccounts.id, label: mailAccounts.label, address: mailAccounts.address, color: mailAccounts.color, provider: mailAccounts.provider }).from(mailAccounts).where(inArray(mailAccounts.id, accountIds))
    : [];
  const last = msgs[msgs.length - 1];
  return {
    conv,
    contacts: contacts.map((c) => ({ ...c, addresses: addresses.filter((a) => a.contactId === c.id).map((a) => a.address) })),
    accounts,
    threads,
    messages: msgs.map((m) => {
      const body = newText(m.text, { quotedFrom: m.quotedFrom, signatureFrom: m.signatureFrom });
      return {
        ...m,
        date: m.date.toISOString(),
        body,
        hasQuote: m.quotedFrom != null,
        hasSignature: m.signatureFrom != null,
      };
    }),
    waitingSince: last && !last.fromMe && last.folder === "inbox" ? last.date.toISOString() : null,
  };
}

export type ConversationView = NonNullable<Awaited<ReturnType<typeof getConversation>>>;

export async function conversationIdForThread(threadId: number) {
  const [t] = await db.select({ c: mailThreads.conversationId }).from(mailThreads).where(eq(mailThreads.id, threadId));
  return t?.c ?? null;
}

/** Find a conversation by contact name / address (MCP "Summarize my chat with Jonas"). */
export async function findConversations(nameOrAddress: string) {
  const q = likeEsc(nameOrAddress.trim());
  return db
    .selectDistinct({ id: mailConversations.id, title: mailConversations.title, kind: mailConversations.kind })
    .from(mailConversations)
    .leftJoin(mailContactAddresses, eq(mailContactAddresses.contactId, mailConversations.contactId))
    .where(sql`${mailConversations.title} ilike ${q} or ${mailContactAddresses.address} ilike ${q}`)
    .limit(10);
}

async function recomputeConversations(convIds: number[]) {
  if (!convIds.length) return;
  const ctx = await loadContext();
  const threads = await db.select({ id: mailThreads.id }).from(mailThreads).where(inArray(mailThreads.conversationId, convIds));
  for (const t of threads) await conversationForThread(t.id, ctx);
  await cleanupConversations();
}

export async function cleanupConversations() {
  await db.execute(sql`delete from mail_conversations cv where not exists (select 1 from mail_threads t where t.conversation_id = cv.id)`);
}

/** Merge two contacts (person wrote from work + private address) into one chat. */
export async function mergeContacts(targetContactId: number, sourceContactId: number) {
  if (targetContactId === sourceContactId) return;
  const convs = await db
    .select({ id: mailConversations.id })
    .from(mailConversations)
    .where(sql`${mailConversations.contactId} in (${targetContactId}, ${sourceContactId}) or ${mailConversations.participantIds} && array[${targetContactId}, ${sourceContactId}]::int[]`);
  await db.update(mailContactAddresses).set({ contactId: targetContactId }).where(eq(mailContactAddresses.contactId, sourceContactId));
  await db.update(mailMessages).set({ fromContactId: targetContactId }).where(eq(mailMessages.fromContactId, sourceContactId));
  const [src] = await db.select({ vip: mailContacts.vip }).from(mailContacts).where(eq(mailContacts.id, sourceContactId));
  if (src?.vip) await db.update(mailContacts).set({ vip: true }).where(eq(mailContacts.id, targetContactId));
  await db.update(mailConversations).set({ contactId: null }).where(eq(mailConversations.contactId, sourceContactId));
  // Contacts module: keep project assignments and sources (the FK cascade would delete them).
  await db.execute(sql`insert into contact_projects (contact_id, project_id, created_at, created_by)
    select ${targetContactId}, project_id, created_at, created_by from contact_projects where contact_id = ${sourceContactId}
    on conflict do nothing`);
  await db.execute(sql`update contact_sources set contact_id = ${targetContactId} where contact_id = ${sourceContactId}`);
  await db.execute(sql`update project_inbound_items set contact_id = ${targetContactId} where contact_id = ${sourceContactId}`);
  await db.delete(mailContacts).where(eq(mailContacts.id, sourceContactId));
  await recomputeConversations(convs.map((c) => c.id));
}

/** Split an address off its contact into its own chat. */
export async function splitAddress(address: string) {
  const a = normalizeAddress(address);
  const [row] = await db.select().from(mailContactAddresses).where(eq(mailContactAddresses.address, a));
  if (!row) return;
  const others = await db.select().from(mailContactAddresses).where(eq(mailContactAddresses.contactId, row.contactId));
  if (others.length < 2) return;
  const [old] = await db.select().from(mailContacts).where(eq(mailContacts.id, row.contactId));
  const [c] = await db
    .insert(mailContacts)
    .values({ name: old?.name ?? displayName(null, a), primaryAddress: a, kind: old?.kind ?? "person", avatarColor: avatarColorFor(a) })
    .returning({ id: mailContacts.id });
  await db.update(mailContactAddresses).set({ contactId: c.id }).where(eq(mailContactAddresses.address, a));
  await db.update(mailMessages).set({ fromContactId: c.id }).where(eq(mailMessages.fromAddress, a));
  // Contacts module: the split-off address keeps its mail counters and stays in the same
  // projects, so its mail keeps showing there.
  await db.execute(sql`update contact_sources set contact_id = ${c.id} where contact_id = ${row.contactId} and kind = 'mail' and address = ${a}`);
  await db.execute(sql`insert into contact_projects (contact_id, project_id, created_at, created_by)
    select ${c.id}, project_id, created_at, created_by from contact_projects where contact_id = ${row.contactId}
    on conflict do nothing`);
  if (old?.primaryAddress === a) {
    const next = others.find((o) => o.address !== a);
    if (next) await db.update(mailContacts).set({ primaryAddress: next.address }).where(eq(mailContacts.id, row.contactId));
  }
  const convs = await db.select({ id: mailConversations.id }).from(mailConversations).where(sql`${mailConversations.contactId} = ${row.contactId} or ${row.contactId} = any(${mailConversations.participantIds})`);
  await recomputeConversations(convs.map((x) => x.id));
}

export async function setPinned(convId: number, pinned: boolean) {
  await db.update(mailConversations).set({ pinned }).where(eq(mailConversations.id, convId));
}

export async function setVip(contactId: number, vip: boolean) {
  await db.update(mailContacts).set({ vip }).where(eq(mailContacts.id, contactId));
}

/** Contact autocomplete for compose. */
export async function searchContacts(q: string, limit = 8) {
  const like = likeEsc(q.trim().toLowerCase());
  return db
    .select({ address: mailContactAddresses.address, name: mailContacts.name, vip: mailContacts.vip })
    .from(mailContactAddresses)
    .innerJoin(mailContacts, eq(mailContacts.id, mailContactAddresses.contactId))
    .where(sql`(${mailContactAddresses.address} ilike ${like} or ${mailContacts.name} ilike ${like}) and ${mailContacts.kind} = 'person'`)
    .orderBy(desc(mailContacts.vip))
    .limit(limit);
}

/** Merge candidates: other person contacts with the same first name or the same address local part. */
export async function mergeCandidates(contactId: number) {
  const [c] = await db.select().from(mailContacts).where(eq(mailContacts.id, contactId));
  if (!c) return [];
  const first = (c.name ?? "").split(" ")[0];
  const local = c.primaryAddress.split("@")[0];
  return db
    .select({ id: mailContacts.id, name: mailContacts.name, address: mailContacts.primaryAddress })
    .from(mailContacts)
    .where(
      and(
        sql`${mailContacts.id} <> ${contactId}`,
        eq(mailContacts.kind, "person"),
        sql`(${first ? sql`${mailContacts.name} ilike ${first + "%"}` : sql`false`} or split_part(${mailContacts.primaryAddress}, '@', 1) = ${local})`,
      ),
    )
    .limit(8);
}
