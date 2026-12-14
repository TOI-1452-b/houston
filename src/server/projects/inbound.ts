// The project as the inbound channel: references to things that came in from outside (today:
// mail from contacts assigned to the project). Items are references only; the source keeps the
// original (a mail is never moved). `read_at` only drives the project's badge.
import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { projectInboundItems, projects, type InboundSource } from "@/db/schema/projects";

export type InboundItemInput = {
  projectId: number;
  source: InboundSource;
  sourceRef: string;
  contactId?: number | null;
  title: string;
  snippet?: string | null;
  actorName?: string | null;
  actorAddress?: string | null;
  link?: string | null;
  occurredAt: Date;
  /** null / undefined = unread. */
  readAt?: Date | null;
};

export type InboundItem = typeof projectInboundItems.$inferSelect;

/** Adds items; an item already in the project (same source + ref) is left alone. Returns the new ones. */
export async function addInboundItems(items: InboundItemInput[]): Promise<InboundItem[]> {
  if (!items.length) return [];
  const out: InboundItem[] = [];
  for (let i = 0; i < items.length; i += 500) {
    const chunk = items.slice(i, i + 500).map((x) => ({
      ...x,
      contactId: x.contactId ?? null,
      snippet: x.snippet ?? null,
      actorName: x.actorName ?? null,
      actorAddress: x.actorAddress ?? null,
      link: x.link ?? null,
      readAt: x.readAt ?? null,
    }));
    out.push(...(await db.insert(projectInboundItems).values(chunk).onConflictDoNothing().returning()));
  }
  return out;
}

export async function listInbound(f: { projectId?: number; unreadOnly?: boolean; limit?: number; offset?: number } = {}) {
  const conds: SQL[] = [];
  if (f.projectId != null) conds.push(eq(projectInboundItems.projectId, f.projectId));
  if (f.unreadOnly) conds.push(isNull(projectInboundItems.readAt));
  const where = conds.length ? and(...conds) : undefined;
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({ item: projectInboundItems, projectName: projects.name })
      .from(projectInboundItems)
      .innerJoin(projects, eq(projects.id, projectInboundItems.projectId))
      .where(where)
      .orderBy(desc(projectInboundItems.occurredAt), desc(projectInboundItems.id))
      .limit(Math.min(f.limit ?? 50, 500))
      .offset(f.offset ?? 0),
    db.select({ total: sql<number>`count(*)::int` }).from(projectInboundItems).where(where),
  ]);
  return { items: rows.map((r) => ({ ...r.item, projectName: r.projectName })), total };
}

/** Unread items per project (only projects that have some). */
export async function inboundUnreadCounts(): Promise<Map<number, number>> {
  const rows = await db
    .select({ projectId: projectInboundItems.projectId, n: sql<number>`count(*)::int` })
    .from(projectInboundItems)
    .where(isNull(projectInboundItems.readAt))
    .groupBy(projectInboundItems.projectId);
  return new Map(rows.map((r) => [r.projectId, r.n]));
}

export async function inboundUnreadCount(projectId: number): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(projectInboundItems)
    .where(and(eq(projectInboundItems.projectId, projectId), isNull(projectInboundItems.readAt)));
  return r?.n ?? 0;
}

/**
 * Marks items read (or unread with `read: false`): by ids, or every item of a project.
 * Only the project badge changes, never the source's own read state.
 */
export async function markInboundRead(f: { ids?: number[]; projectId?: number; read?: boolean }): Promise<number> {
  const read = f.read ?? true;
  const conds: SQL[] = [];
  if (f.ids?.length) conds.push(inArray(projectInboundItems.id, f.ids));
  if (f.projectId != null) conds.push(eq(projectInboundItems.projectId, f.projectId));
  if (!conds.length) throw new Error("Give item ids or a project");
  conds.push(read ? isNull(projectInboundItems.readAt) : sql`${projectInboundItems.readAt} is not null`);
  const rows = await db
    .update(projectInboundItems)
    .set({ readAt: read ? new Date() : null })
    .where(and(...conds))
    .returning({ id: projectInboundItems.id });
  return rows.length;
}

/** Removes items whose source object is gone (e.g. the mail was deleted). */
export async function removeInboundItems(source: InboundSource, refs: string[]): Promise<number> {
  if (!refs.length) return 0;
  const rows = await db
    .delete(projectInboundItems)
    .where(and(eq(projectInboundItems.source, source), inArray(projectInboundItems.sourceRef, refs)))
    .returning({ id: projectInboundItems.id });
  return rows.length;
}
