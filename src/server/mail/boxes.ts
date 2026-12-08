import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { mailBoxes, mailBoxMemberships, mailMessages, type RuleCondition } from "@/db/schema/mail";
import { ensureDefaultBoxes, loadContext } from "./context";
import { classifyMessages } from "./ingest";
import { evalRules, describeRules } from "./rules";

export type BoxView = typeof mailBoxes.$inferSelect & { description: string; count30: number };

export async function listBoxes(): Promise<BoxView[]> {
  await ensureDefaultBoxes();
  const boxes = await db.select().from(mailBoxes).orderBy(asc(mailBoxes.position), asc(mailBoxes.id));
  const counts = (await db.execute(sql`
    select b.box_id, count(*)::int as n from mail_box_memberships b join mail_messages m on m.id = b.message_id
    where not b.rejected and m.date >= now() - interval '30 days' and m.folder in ('inbox','sent','archive')
    group by b.box_id
  `)) as unknown as { box_id: number; n: number }[];
  const map = new Map(counts.map((c) => [Number(c.box_id), Number(c.n)]));
  return boxes.map((b) => ({ ...b, description: b.kind === "smart" ? describeRules(b.rules) : (b.prompt ?? ""), count30: map.get(b.id) ?? 0 }));
}

/** Find a box by id, key or (unique) name. Ambiguous names return candidates. */
export async function findBox(idOrName: string | number) {
  const all = await db.select().from(mailBoxes);
  const s = String(idOrName).trim().toLowerCase().replace(/^✦\s*/, "");
  const exact = all.filter((b) => String(b.id) === s || b.key === s || b.name.toLowerCase() === s);
  if (exact.length === 1) return { box: exact[0] };
  const partial = all.filter((b) => b.name.toLowerCase().includes(s));
  if (partial.length === 1) return { box: partial[0] };
  return { candidates: (exact.length ? exact : partial).map((b) => ({ id: b.id, name: b.name, kind: b.kind })) };
}

/** Re-run smart-box rules over recent mail (rules changed, time-based rules). */
export async function recomputeRuleBoxes(days = 90) {
  const ctx = await loadContext();
  const since = new Date(Date.now() - days * 86_400_000);
  const lastPerThread = (await db.execute(sql`
    select distinct on (thread_id) thread_id, id from mail_messages
    where date >= ${since.toISOString()} and folder not in ('drafts','trash') order by thread_id, date desc, id desc
  `)) as unknown as { thread_id: number; id: number }[];
  const lastIds = new Set(lastPerThread.map((r) => Number(r.id)));
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const rows = await db.select().from(mailMessages).where(gte(mailMessages.date, since)).orderBy(asc(mailMessages.id)).limit(pageSize).offset(offset);
    if (!rows.length) break;
    // classifyMessages uses lastIdOfThread per call; pass per-message facts by splitting.
    const lasts = rows.filter((r) => lastIds.has(r.id));
    const others = rows.filter((r) => !lastIds.has(r.id));
    await classifyMessages(others, ctx, -1);
    await classifyMessages(lasts, ctx);
    if (rows.length < pageSize) break;
  }
}

/** Live preview while editing a rule: matches in the last 30 days. */
export async function previewRules(rules: RuleCondition[]) {
  const ctx = await loadContext();
  const since = new Date(Date.now() - 30 * 86_400_000);
  const rows = await db.select().from(mailMessages).where(and(gte(mailMessages.date, since), inArray(mailMessages.folder, ["inbox", "sent", "archive"]))).orderBy(desc(mailMessages.date)).limit(5000);
  const last = (await db.execute(sql`
    select distinct on (thread_id) id from mail_messages where date >= ${since.toISOString()} and folder not in ('drafts','trash') order by thread_id, date desc, id desc
  `)) as unknown as { id: number }[];
  const lastIds = new Set(last.map((r) => Number(r.id)));
  const hits = rows.filter((m) =>
    evalRules(rules, { ...m, iWroteLast: m.fromMe && lastIds.has(m.id) }, ctx),
  );
  return { count: hits.length, sample: hits.slice(0, 5).map((m) => ({ id: m.id, threadId: m.threadId, from: m.fromName || m.fromAddress, subject: m.subject })) };
}

export async function createSmartBox(input: { name: string; rules: RuleCondition[]; alsoShow?: boolean; icon?: string }) {
  const [{ max }] = (await db.execute(sql`select coalesce(max(position), -1)::int as max from mail_boxes`)) as unknown as { max: number }[];
  const [b] = await db
    .insert(mailBoxes)
    .values({ kind: "smart", name: input.name, rules: input.rules, alsoShow: input.alsoShow ?? false, icon: input.icon ?? "▢", position: Number(max) + 1 })
    .returning();
  await recomputeRuleBoxes();
  return b;
}

export async function updateSmartBox(id: number, patch: Partial<{ name: string; rules: RuleCondition[]; alsoShow: boolean; enabled: boolean; icon: string }>) {
  await db.update(mailBoxes).set({ ...patch, updatedAt: new Date() }).where(and(eq(mailBoxes.id, id), eq(mailBoxes.kind, "smart")));
  if (patch.rules || patch.alsoShow !== undefined || patch.enabled !== undefined) await recomputeRuleBoxes();
}

export async function reorderBoxes(ids: number[]) {
  await db.transaction(async (tx) => {
    for (const [i, id] of ids.entries()) await tx.update(mailBoxes).set({ position: i }).where(eq(mailBoxes.id, id));
  });
  await recomputeRuleBoxes();
}

export async function deleteBox(id: number) {
  await db.delete(mailBoxes).where(eq(mailBoxes.id, id));
}

export async function createPromptBox(input: { name: string; prompt: string; accountIds?: number[] }) {
  const [{ max }] = (await db.execute(sql`select coalesce(max(position), -1)::int as max from mail_boxes`)) as unknown as { max: number }[];
  const [b] = await db
    .insert(mailBoxes)
    .values({ kind: "prompt", name: input.name.replace(/^✦\s*/, ""), prompt: input.prompt, accountIds: input.accountIds ?? [], icon: "✦", position: Number(max) + 1 })
    .returning();
  // New box: let the classifier look at recent mail again.
  await db.execute(sql`delete from mail_classified where message_id in (select id from mail_messages where date >= now() - interval '30 days')`);
  return b;
}

export async function updatePromptBox(id: number, patch: Partial<{ name: string; prompt: string; accountIds: number[]; enabled: boolean }>) {
  const set = { ...patch, ...(patch.name ? { name: patch.name.replace(/^✦\s*/, "") } : {}), updatedAt: new Date() };
  await db.update(mailBoxes).set(set).where(and(eq(mailBoxes.id, id), eq(mailBoxes.kind, "prompt")));
  if (patch.prompt || patch.accountIds) {
    await db.delete(mailBoxMemberships).where(and(eq(mailBoxMemberships.boxId, id), eq(mailBoxMemberships.source, "ai")));
    await db.execute(sql`delete from mail_classified where message_id in (select id from mail_messages where date >= now() - interval '30 days')`);
  }
}

/** Save a "Test on last 30 days" result as memberships (so the box is filled right away). */
export async function applyTestResult(boxId: number, matches: { id: number; reason: string }[]) {
  if (!matches.length) return;
  await db
    .insert(mailBoxMemberships)
    .values(matches.map((m) => ({ messageId: m.id, boxId, source: "ai" as const, reason: m.reason.slice(0, 200) })))
    .onConflictDoNothing();
}
