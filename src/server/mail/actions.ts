import { and, eq, inArray, notLike, sql } from "drizzle-orm";
import { db } from "@/db";
import { mailActivity, mailBoxMemberships, mailMessages, mailOutbox, type MailFolder } from "@/db/schema/mail";
import { tasks } from "@/db/schema";
import { loadContext } from "./context";
import { refreshThread } from "./ingest";

export type Actor = "user" | "claude_mcp";

/** Message ids for a selection of messages and/or whole threads. */
export async function resolveMessageIds(sel: { messageIds?: number[]; threadIds?: number[]; folders?: MailFolder[] }): Promise<number[]> {
  const ids = new Set(sel.messageIds ?? []);
  if (sel.threadIds?.length) {
    const rows = await db
      .select({ id: mailMessages.id })
      .from(mailMessages)
      .where(
        and(
          inArray(mailMessages.threadId, sel.threadIds),
          sel.folders?.length ? inArray(mailMessages.folder, sel.folders) : sql`true`,
        ),
      );
    for (const r of rows) ids.add(r.id);
  }
  return [...ids];
}

/** Queue provider writes, grouped by account. Local-only rows (pending sends) are skipped. */
async function enqueue(messageIds: number[], action: Record<string, unknown>, actor: Actor) {
  if (!messageIds.length) return;
  const rows = await db
    .select({ accountId: mailMessages.accountId, remoteId: mailMessages.remoteId })
    .from(mailMessages)
    .where(and(inArray(mailMessages.id, messageIds), notLike(mailMessages.remoteId, "local:%")));
  const byAccount = new Map<number, string[]>();
  for (const r of rows) byAccount.set(r.accountId, [...(byAccount.get(r.accountId) ?? []), r.remoteId]);
  for (const [accountId, remoteIds] of byAccount)
    await db.insert(mailOutbox).values({ kind: "action", accountId, action: { ...action, remoteIds }, createdBy: actor });
}

async function touchThreads(messageIds: number[]) {
  if (!messageIds.length) return;
  const rows = await db.selectDistinct({ t: mailMessages.threadId }).from(mailMessages).where(inArray(mailMessages.id, messageIds));
  const ctx = await loadContext();
  for (const r of rows) if (r.t) await refreshThread(r.t, ctx);
}

export async function setSeen(messageIds: number[], seen: boolean, actor: Actor = "user") {
  if (!messageIds.length) return 0;
  const changed = await db
    .update(mailMessages)
    .set({ seen })
    .where(and(inArray(mailMessages.id, messageIds), sql`${mailMessages.seen} <> ${seen}`))
    .returning({ id: mailMessages.id });
  await enqueue(changed.map((c) => c.id), { op: "flags", seen }, actor);
  return changed.length;
}

export async function setFlagged(messageIds: number[], flagged: boolean, actor: Actor = "user") {
  await db.update(mailMessages).set({ flagged }).where(inArray(mailMessages.id, messageIds));
  await enqueue(messageIds, { op: "flags", flagged }, actor);
}

export async function moveMessages(messageIds: number[], folder: MailFolder, actor: Actor = "user") {
  if (!messageIds.length) return 0;
  const moved = await db
    .update(mailMessages)
    .set({ folder })
    .where(and(inArray(mailMessages.id, messageIds), sql`${mailMessages.folder} <> ${folder}`))
    .returning({ id: mailMessages.id });
  const ids = moved.map((m) => m.id);
  await enqueue(ids, folder === "trash" ? { op: "trash" } : { op: "move", folder }, actor);
  await touchThreads(ids);
  if (actor === "claude_mcp" && ids.length)
    await db.insert(mailActivity).values({ text: `${folder === "trash" ? "Deleted" : `Moved to ${folder}`} ${ids.length} mail(s) · Claude · MCP`, actor });
  return ids.length;
}

/** Archive = move the inbox messages of the selection out of the inbox. */
export async function archive(sel: { messageIds?: number[]; threadIds?: number[] }, actor: Actor = "user") {
  const ids = await resolveMessageIds({ ...sel, folders: ["inbox"] });
  return moveMessages(ids, "archive", actor);
}

/** "Not this box" on a prompt box: hides the mail there and keeps it as a negative example. */
export async function rejectBoxMembership(messageId: number, boxId: number) {
  await db
    .insert(mailBoxMemberships)
    .values({ messageId, boxId, source: "user", rejected: true, reason: "Not this box" })
    .onConflictDoUpdate({ target: [mailBoxMemberships.messageId, mailBoxMemberships.boxId], set: { rejected: true, source: "user" } });
}

/** Make task (VITA-128): a task linked to the mail. */
export async function makeTaskFromMail(messageId: number, actor: Actor = "user", title?: string) {
  const [m] = await db
    .select({ subject: mailMessages.subject, fromName: mailMessages.fromName, fromAddress: mailMessages.fromAddress, threadId: mailMessages.threadId, snippet: mailMessages.snippet })
    .from(mailMessages)
    .where(eq(mailMessages.id, messageId));
  if (!m) throw new Error("Mail not found");
  const [t] = await db
    .insert(tasks)
    .values({
      title: title ?? (m.subject || "Follow up on mail"),
      description: `From ${m.fromName || m.fromAddress}: ${m.snippet}\n\nMail: /mail?thread=${m.threadId}`,
      source: "mail",
      linkedMailId: messageId,
      createdBy: actor,
      updatedBy: actor,
    })
    .returning({ id: tasks.id });
  await db.insert(mailActivity).values({ text: `Task created from "${m.subject}"`, actor, messageId });
  return { taskId: t.id, threadId: m.threadId };
}
