// Contacts service: UI (server actions) and MCP tools both call these.
import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { activity, projects } from "@/db/schema/projects";
import { contactProjects } from "@/db/schema/contacts";
import { mailContactAddresses, mailContacts, mailConversations } from "@/db/schema/mail";
import { normalizeAddress } from "@/server/mail/addresses";
import { likeEsc } from "@/server/mail/list";
import { NotFoundError, resolveProjectId } from "@/server/projects/service";
import { syncAddressBooks } from "./addressbook-sync";
import { backfillContactMail, mailLink } from "./route";
import { KEYS, getSyncStatusRaw, readCursor } from "./state";
import { syncMailContacts } from "./sync-mail";

export type Actor = "user" | "claude_mcp" | "system";
export const CONTACT_FILTERS = ["people", "correspondents", "addressbook", "assigned", "all"] as const;
export type ContactFilter = (typeof CONTACT_FILTERS)[number];
export const DEFAULT_BACKFILL_DAYS = 30;

export const contactLink = (id: number) => `/mail/contacts?contact=${id}`;

export type ContactRow = {
  id: number;
  name: string | null;
  primaryAddress: string;
  kind: "person" | "list" | "noreply";
  vip: boolean;
  avatarColor: string;
  addresses: string[];
  company: string | null;
  received: number;
  sent: number;
  lastSeenAt: string | null;
  inAddressBook: boolean;
  projects: { id: number; name: string }[];
};

export type ListContactsInput = { filter?: ContactFilter; projectId?: number | null; q?: string | null; limit?: number; offset?: number };

function filterSql(f: ContactFilter): SQL {
  switch (f) {
    case "people":
      return sql`c.kind = 'person' and (exists (select 1 from contact_sources s where s.contact_id = c.id) or exists (select 1 from contact_projects cp where cp.contact_id = c.id))`;
    case "correspondents":
      return sql`exists (select 1 from contact_sources s where s.contact_id = c.id and s.sent_count > 0)`;
    case "addressbook":
      return sql`exists (select 1 from contact_sources s where s.contact_id = c.id and s.kind = 'addressbook')`;
    case "assigned":
      return sql`exists (select 1 from contact_projects cp where cp.contact_id = c.id)`;
    case "all":
      return sql`(exists (select 1 from contact_sources s where s.contact_id = c.id) or exists (select 1 from contact_projects cp where cp.contact_id = c.id))`;
  }
}

export async function listContacts(f: ListContactsInput = {}): Promise<{ contacts: ContactRow[]; total: number }> {
  const conds: SQL[] = [filterSql(f.filter ?? "people")];
  if (f.projectId != null) conds.push(sql`exists (select 1 from contact_projects cp where cp.contact_id = c.id and cp.project_id = ${f.projectId})`);
  const q = f.q?.trim();
  if (q) {
    const like = likeEsc(q);
    conds.push(sql`(c.name ilike ${like}
      or exists (select 1 from mail_contact_addresses a where a.contact_id = c.id and a.address ilike ${like})
      or exists (select 1 from contact_sources s where s.contact_id = c.id and s.company ilike ${like}))`);
  }
  const where = sql.join(conds, sql` and `);
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  const rows = (await db.execute(sql`
    select c.id, c.name, c.primary_address, c.kind, c.vip, c.avatar_color,
      coalesce((select array_agg(a.address order by a.address = c.primary_address desc, a.address) from mail_contact_addresses a where a.contact_id = c.id), '{}') as addresses,
      (select s.company from contact_sources s where s.contact_id = c.id and s.company is not null order by s.updated_at desc limit 1) as company,
      coalesce(st.received, 0)::int as received, coalesce(st.sent, 0)::int as sent, st.last_seen_at, coalesce(st.ab, false) as in_ab,
      coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name) order by p.name) from contact_projects cp join projects p on p.id = cp.project_id where cp.contact_id = c.id), '[]') as projects
    from mail_contacts c
    left join lateral (
      select sum(s.received_count) as received, sum(s.sent_count) as sent, max(s.last_seen_at) as last_seen_at, bool_or(s.kind = 'addressbook') as ab
      from contact_sources s where s.contact_id = c.id
    ) st on true
    where ${where}
    order by st.last_seen_at desc nulls last, c.name asc, c.id asc
    limit ${limit} offset ${f.offset ?? 0}
  `)) as unknown as Record<string, unknown>[];
  const [{ total }] = (await db.execute(sql`select count(*)::int as total from mail_contacts c where ${where}`)) as unknown as { total: number }[];
  return { contacts: rows.map(toRow), total };
}

function toRow(r: Record<string, unknown>): ContactRow {
  return {
    id: Number(r.id),
    name: (r.name as string) ?? null,
    primaryAddress: String(r.primary_address),
    kind: r.kind as ContactRow["kind"],
    vip: !!r.vip,
    avatarColor: String(r.avatar_color),
    addresses: (r.addresses as string[]) ?? [],
    company: (r.company as string) ?? null,
    received: Number(r.received ?? 0),
    sent: Number(r.sent ?? 0),
    lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at as string).toISOString() : null,
    inAddressBook: !!r.in_ab,
    projects: (typeof r.projects === "string" ? JSON.parse(r.projects) : r.projects) as { id: number; name: string }[],
  };
}

export const searchContacts = (q: string, limit = 20) => listContacts({ filter: "all", q, limit });

/** Contact id from an id, an address or a (unique) name. */
export async function resolveContactId(ref: number | string): Promise<number> {
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) {
    const [c] = await db.select({ id: mailContacts.id }).from(mailContacts).where(eq(mailContacts.id, Number(s)));
    if (c) return c.id;
  }
  if (s.includes("@")) {
    const [a] = await db.select({ id: mailContactAddresses.contactId }).from(mailContactAddresses).where(eq(mailContactAddresses.address, normalizeAddress(s)));
    if (a) return a.id;
    throw new NotFoundError(`No contact with the address ${s}`);
  }
  const exact = await db.select({ id: mailContacts.id }).from(mailContacts).where(sql`lower(${mailContacts.name}) = lower(${s})`).limit(5);
  if (exact.length === 1) return exact[0].id;
  const { contacts } = await listContacts({ filter: "all", q: s, limit: 6 });
  if (contacts.length === 1) return contacts[0].id;
  if (exact.length > 1 || contacts.length > 1)
    throw new Error(`"${s}" matches several contacts: ${contacts.map((c) => `${c.name ?? c.primaryAddress} <${c.primaryAddress}> (id ${c.id})`).join(", ")}`);
  throw new NotFoundError(`Contact not found: ${s}`);
}

export async function getContact(id: number) {
  const [c] = await db.select().from(mailContacts).where(eq(mailContacts.id, id));
  if (!c) return null;
  const [addresses, sources, projs, mails, conv] = await Promise.all([
    db.select({ address: mailContactAddresses.address }).from(mailContactAddresses).where(eq(mailContactAddresses.contactId, id)),
    db.execute(sql`
      select s.kind, s.account_id, acc.label as account_label, acc.color as account_color, s.address, s.name, s.company, s.phones,
        s.received_count, s.sent_count, s.last_seen_at, s.updated_at
      from contact_sources s join mail_accounts acc on acc.id = s.account_id
      where s.contact_id = ${id} order by acc.position, acc.id, s.kind`) as unknown as Promise<Record<string, unknown>[]>,
    db
      .select({ id: projects.id, name: projects.name, archived: sql<boolean>`${projects.archivedAt} is not null`, assignedAt: contactProjects.createdAt })
      .from(contactProjects)
      .innerJoin(projects, eq(projects.id, contactProjects.projectId))
      .where(eq(contactProjects.contactId, id))
      .orderBy(projects.name),
    db.execute(sql`
      select m.id, m.thread_id, m.subject, m.snippet, m.date, m.from_me, m.seen, m.folder, m.account_id
      from mail_messages m
      where m.folder not in ('spam', 'trash', 'drafts')
        and (m.from_address in (select address from mail_contact_addresses where contact_id = ${id})
          or (m.from_me and exists (
            select 1 from jsonb_array_elements(m."to" || m.cc) r
            where lower(r->>'address') in (select address from mail_contact_addresses where contact_id = ${id}))))
      order by m.date desc limit 10`) as unknown as Promise<Record<string, unknown>[]>,
    db.select({ id: mailConversations.id }).from(mailConversations).where(eq(mailConversations.key, `p:${id}`)),
  ]);
  const ab = sources.filter((s) => s.kind === "addressbook");
  const phones = [...new Set(sources.flatMap((s) => (s.phones as string[]) ?? []))];
  const company = (ab.find((s) => s.company)?.company as string) ?? (sources.find((s) => s.company)?.company as string) ?? null;
  const addrs = addresses.map((a) => a.address).sort((a, b) => (a === c.primaryAddress ? -1 : b === c.primaryAddress ? 1 : a.localeCompare(b)));
  return {
    id: c.id,
    name: c.name,
    primaryAddress: c.primaryAddress,
    kind: c.kind,
    vip: c.vip,
    avatarColor: c.avatarColor,
    addresses: addrs,
    phones,
    company,
    projects: projs.map((p) => ({ ...p, assignedAt: p.assignedAt.toISOString() })),
    sources: sources.map((s) => ({
      kind: s.kind as "mail" | "addressbook",
      accountId: Number(s.account_id),
      accountLabel: String(s.account_label),
      accountColor: String(s.account_color),
      address: (s.address as string) ?? null,
      name: (s.name as string) ?? null,
      received: Number(s.received_count),
      sent: Number(s.sent_count),
      lastSeenAt: s.last_seen_at ? new Date(s.last_seen_at as string).toISOString() : null,
    })),
    recentMail: mails.map((m) => ({
      id: Number(m.id),
      threadId: m.thread_id == null ? null : Number(m.thread_id),
      subject: String(m.subject || "(no subject)"),
      snippet: String(m.snippet ?? ""),
      date: new Date(m.date as string).toISOString(),
      fromMe: !!m.from_me,
      seen: !!m.seen,
      link: mailLink(m.thread_id == null ? null : Number(m.thread_id)),
    })),
    conversationId: conv[0]?.id ?? null,
  };
}

export type ContactDetail = NonNullable<Awaited<ReturnType<typeof getContact>>>;

async function contactLabel(id: number) {
  const [c] = await db.select({ name: mailContacts.name, address: mailContacts.primaryAddress }).from(mailContacts).where(eq(mailContacts.id, id));
  return c ? (c.name ? `${c.name} <${c.address}>` : c.address) : `#${id}`;
}

/**
 * Assigns a contact to a project. From now on mail from any of the contact's addresses also
 * shows in the project (never moved). Pulls in the last `backfillDays` days of mail.
 */
export async function assignContact(contactRef: number | string, projectRef: number | string, opts: { actor?: Actor; backfillDays?: number; now?: Date } = {}) {
  const contactId = await resolveContactId(contactRef);
  const projectId = await resolveProjectId(projectRef);
  const actor = opts.actor ?? "user";
  const inserted = await db.insert(contactProjects).values({ contactId, projectId, createdBy: actor }).onConflictDoNothing().returning();
  const label = await contactLabel(contactId);
  if (inserted.length) {
    await db.insert(activity).values({ projectId, entity: "project", field: "contact", newValue: label, text: `Contact ${label} assigned`, actor });
  }
  const backfilled = await backfillContactMail(contactId, projectId, opts.backfillDays ?? DEFAULT_BACKFILL_DAYS, opts.now);
  return { contactId, projectId, assigned: inserted.length > 0, alreadyAssigned: inserted.length === 0, backfilled };
}

/** Stops routing new mail. Items already in the project stay there as history. */
export async function unassignContact(contactRef: number | string, projectRef: number | string, opts: { actor?: Actor } = {}) {
  const contactId = await resolveContactId(contactRef);
  const projectId = await resolveProjectId(projectRef);
  const removed = await db
    .delete(contactProjects)
    .where(and(eq(contactProjects.contactId, contactId), eq(contactProjects.projectId, projectId)))
    .returning();
  if (removed.length) {
    const label = await contactLabel(contactId);
    await db.insert(activity).values({ projectId, entity: "project", field: "contact", oldValue: label, text: `Contact ${label} removed`, actor: opts.actor ?? "user" });
  }
  return { contactId, projectId, removed: removed.length > 0 };
}

/** Contacts assigned to a project (project inbox panel). */
export async function projectContacts(projectId: number) {
  return (await listContacts({ filter: "assigned", projectId, limit: 500 })).contacts;
}

export async function getContactSyncStatus() {
  const [status, mailCursor, routeCursor, [{ max }], [{ n: contacts }]] = await Promise.all([
    getSyncStatusRaw(),
    readCursor(KEYS.mailCursor),
    readCursor(KEYS.routeCursor),
    db.execute(sql`select coalesce(max(id), 0)::int as max from mail_messages`) as unknown as Promise<{ max: number }[]>,
    db.execute(sql`select count(distinct contact_id)::int as n from contact_sources`) as unknown as Promise<{ n: number }[]>,
  ]);
  return {
    lastMailSyncAt: status.lastMailSyncAt ?? null,
    lastAddressBookSyncAt: status.lastAddressBookSyncAt ?? null,
    addressBooks: status.addressBooks ?? [],
    contacts,
    mailCursor: mailCursor ?? 0,
    mailPending: Math.max(0, max - (mailCursor ?? 0)),
    routing: routeCursor == null ? "not started" : max - routeCursor > 0 ? `${max - routeCursor} mails to check` : "up to date",
  };
}

/** "Sync now": mail correspondents, optionally the address books; `full` recounts from the first mail. */
export async function syncContacts(opts: { addressBooks?: boolean; full?: boolean } = {}) {
  const mail = await syncMailContacts({ full: opts.full });
  const addressBooks = opts.addressBooks === false ? null : await syncAddressBooks();
  return { mail, addressBooks };
}
