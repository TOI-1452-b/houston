import { sql } from "drizzle-orm";
import { db } from "@/db";
import { boxCounts } from "./list";
import { personalSql } from "./list";
import { getMailSettings } from "./settings";

export type WaitingItem = {
  threadId: number;
  conversationId: number | null;
  name: string;
  address: string;
  avatarColor: string;
  subject: string;
  lastLine: string;
  since: string;
};

/** Threads where the other person wrote last and I haven't answered (personal mail, last 30 days). */
export async function waitingOnMe(limit = 50): Promise<WaitingItem[]> {
  const s = await getMailSettings();
  const personal = personalSql({ ...s.personalFilter, toMe: s.personalFilter.toMe && s.personalFilter.enabled });
  const rows = (await db.execute(sql`
    with last as (
      select distinct on (m.thread_id) m.* from mail_messages m
      where m.date >= now() - interval '30 days' and m.folder in ('inbox', 'sent', 'archive')
      order by m.thread_id, m.date desc, m.id desc
    )
    select m.thread_id, m.conversation_id, coalesce(c.name, m.from_name, m.from_address) as name, m.from_address, c.avatar_color, m.subject, m.snippet, m.date
    from last m
    left join mail_contacts c on c.id = m.from_contact_id
    where not m.from_me and m.folder = 'inbox' and not m.answered and not m.is_noreply
      and m.list_id is null and m.list_unsubscribe is null and coalesce(c.kind, 'person') = 'person'
      and not exists (
        select 1 from mail_box_memberships b join mail_boxes bx on bx.id = b.box_id
        where b.message_id = m.id and bx.key in ('receipts', 'newsletters') and not b.rejected
      )
      and ${personal}
    order by m.date asc
    limit ${limit}
  `)) as unknown as Record<string, unknown>[];
  return rows.map((r) => ({
    threadId: Number(r.thread_id),
    conversationId: r.conversation_id == null ? null : Number(r.conversation_id),
    name: String(r.name),
    address: String(r.from_address),
    avatarColor: String(r.avatar_color ?? "#3A3A37"),
    subject: String(r.subject ?? ""),
    lastLine: String(r.snippet ?? ""),
    since: new Date(r.date as string).toISOString(),
  }));
}

export async function mailStats() {
  const [counts, waiting, settings] = await Promise.all([boxCounts(), waitingOnMe(), getMailSettings()]);
  const focus = counts.boxes.find((b) => b.key === "focus");
  return {
    unreadFocus: focus?.count ?? 0,
    personalFilter: settings.personalFilter.enabled,
    waitingOnMe: waiting.length,
    longestWaiting: waiting[0] ?? null,
    waiting,
    boxes: counts.boxes,
    accounts: counts.accounts,
    drafts: counts.drafts,
    defaultView: settings.defaultView,
  };
}

/** Voice briefing (VITA-139): unread focus count, top 3 senders and how many wait on me. Names only, never bodies. */
export async function mailBriefing(): Promise<{ unreadFocus: number; topSenders: { name: string; count: number }[]; waitingOnMe: number; longestWaiting: string | null }> {
  const s = await getMailSettings();
  const personal = s.personalFilter.enabled ? personalSql(s.personalFilter) : sql`true`;
  const focusUnread = sql`
      from mail_box_memberships b
      join mail_boxes bx on bx.id = b.box_id and bx.key = 'focus'
      join mail_messages m on m.id = b.message_id
      left join mail_contacts c on c.id = m.from_contact_id
      where not b.rejected and m.folder = 'inbox' and not m.seen and ${personal}`;
  // Threads, not messages (same unit as the sidebar and the overview tile).
  const [senders, totals, waiting] = await Promise.all([
    db.execute(sql`
      select coalesce(c.name, m.from_name, m.from_address) as name, count(distinct m.thread_id)::int as n
      ${focusUnread}
      group by 1 order by n desc, name limit 50
    `) as unknown as Promise<{ name: string; n: number }[]>,
    db.execute(sql`select count(distinct m.thread_id)::int as n ${focusUnread}`) as unknown as Promise<{ n: number }[]>,
    waitingOnMe(),
  ]);
  return {
    unreadFocus: Number(totals[0]?.n ?? 0),
    topSenders: senders.slice(0, 3).map((r) => ({ name: String(r.name), count: Number(r.n) })),
    waitingOnMe: waiting.length,
    longestWaiting: waiting[0]?.name ?? null,
  };
}
