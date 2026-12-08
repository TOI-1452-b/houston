import { and, asc, desc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  mailBoxMemberships,
  mailContactAddresses,
  mailContacts,
  mailConversations,
  mailMessages,
  mailThreads,
  type MailAttachment,
  type MailFolder,
} from "@/db/schema/mail";
import { avatarColorFor, displayName, normalizeAddress } from "./addresses";
import type { EngineContext } from "./context";
import type { NormalizedMessage } from "./parse";
import { assignBoxes } from "./rules";
import { attachmentKey, putObject } from "./storage";

/* ---------- Contacts ---------- */

/** Contact id for an address; creates the contact on first sight. */
export async function ensureContact(address: string, name: string | undefined | null, kind: "person" | "list" | "noreply" = "person"): Promise<number> {
  const a = normalizeAddress(address);
  const [hit] = await db
    .select({ id: mailContacts.id, name: mailContacts.name, kind: mailContacts.kind })
    .from(mailContactAddresses)
    .innerJoin(mailContacts, eq(mailContacts.id, mailContactAddresses.contactId))
    .where(eq(mailContactAddresses.address, a));
  if (hit) {
    if (!hit.name && name && !name.includes("@")) await db.update(mailContacts).set({ name: displayName(name, a) }).where(eq(mailContacts.id, hit.id));
    return hit.id;
  }
  const [c] = await db
    .insert(mailContacts)
    .values({ name: displayName(name, a), primaryAddress: a, kind, avatarColor: avatarColorFor(a) })
    .returning({ id: mailContacts.id });
  const inserted = await db.insert(mailContactAddresses).values({ address: a, contactId: c.id }).onConflictDoNothing().returning();
  if (!inserted.length) {
    // Lost a race: use the other contact.
    await db.delete(mailContacts).where(eq(mailContacts.id, c.id));
    return ensureContact(a, name, kind);
  }
  return c.id;
}

/* ---------- Threads ---------- */

const RE_PREFIX = /^\s*((re|aw|fwd?|wg|sv|antw)(\[\d+\])?\s*:\s*)+/i;
export const baseSubject = (s: string) => s.replace(RE_PREFIX, "").trim();

async function findThread(accountId: number, m: Pick<NormalizedMessage, "inReplyTo" | "references" | "messageIdHeader">, providerThreadId?: string | null) {
  if (providerThreadId) {
    const [t] = await db
      .select({ id: mailThreads.id })
      .from(mailThreads)
      .where(and(eq(mailThreads.accountId, accountId), eq(mailThreads.providerThreadId, providerThreadId)));
    if (t) return t.id;
  }
  const ids = [...m.references, ...(m.inReplyTo ? [m.inReplyTo] : [])];
  if (ids.length) {
    const [hit] = await db
      .select({ threadId: mailMessages.threadId })
      .from(mailMessages)
      .where(and(eq(mailMessages.accountId, accountId), inArray(mailMessages.messageIdHeader, ids)))
      .limit(1);
    if (hit?.threadId) return hit.threadId;
  }
  // A reply that arrived before its parent: children referencing this message.
  if (m.messageIdHeader) {
    const [child] = await db
      .select({ threadId: mailMessages.threadId })
      .from(mailMessages)
      .where(and(eq(mailMessages.accountId, accountId), sql`${m.messageIdHeader} = any(${mailMessages.references})`))
      .limit(1);
    if (child?.threadId) return child.threadId;
  }
  return null;
}

/* ---------- Conversations ---------- */

type ThreadMsg = {
  id: number;
  fromAddress: string;
  fromName: string | null;
  to: { address: string; name?: string }[];
  fromMe: boolean;
  listId: string | null;
  isNoreply: boolean;
  date: Date;
  folder: MailFolder;
};

/** Decides which chat a thread belongs to: the person, the mailing list, or a group. */
export async function conversationForThread(threadId: number, ctx: EngineContext): Promise<number | null> {
  const msgs: ThreadMsg[] = await db
    .select({
      id: mailMessages.id,
      fromAddress: mailMessages.fromAddress,
      fromName: mailMessages.fromName,
      to: mailMessages.to,
      fromMe: mailMessages.fromMe,
      listId: mailMessages.listId,
      isNoreply: mailMessages.isNoreply,
      date: mailMessages.date,
      folder: mailMessages.folder,
    })
    .from(mailMessages)
    .where(eq(mailMessages.threadId, threadId))
    .orderBy(asc(mailMessages.date));
  if (!msgs.length) return null;
  const first = msgs[0];
  let key: string;
  let kind: "person" | "list" | "group";
  let title: string;
  let contactId: number | null = null;
  let participantIds: number[] = [];

  const list = msgs.find((m) => m.listId);
  if (list?.listId) {
    const id = list.listId.match(/<([^>]+)>/)?.[1] ?? list.listId;
    key = `l:${id.toLowerCase()}`;
    kind = "list";
    title = list.listId.replace(/<[^>]+>/, "").replace(/"/g, "").trim() || displayName(list.fromName, list.fromAddress);
    contactId = await ensureContact(list.fromAddress, list.fromName, "list");
    participantIds = [contactId];
  } else {
    // Person chat with the sender; a mail addressed (To, not Cc) to several people is a group chat.
    const others = first.fromMe
      ? first.to.filter((a) => !ctx.myAddresses.has(a.address))
      : [{ address: first.fromAddress, name: first.fromName ?? undefined }, ...first.to.filter((a) => !ctx.myAddresses.has(a.address) && a.address !== first.fromAddress)];
    if (!others.length) {
      // Mail to myself: chat with "me".
      others.push({ address: first.fromAddress, name: first.fromName ?? undefined });
    }
    const ids = [] as number[];
    for (const o of others) ids.push(await ensureContact(o.address, o.name, msgs.some((m) => m.isNoreply && m.fromAddress === o.address) ? "noreply" : "person"));
    participantIds = [...new Set(ids)].sort((a, b) => a - b);
    if (!ctx.settings.chat.mergeThreads) {
      key = `t:${threadId}`;
      kind = participantIds.length > 1 ? "group" : "person";
      contactId = participantIds[0];
      title = others.map((o) => displayName(o.name, o.address)).join(", ");
    } else if (participantIds.length > 1) {
      key = `g:${participantIds.join(",")}`;
      kind = "group";
      const names = await db.select({ name: mailContacts.name }).from(mailContacts).where(inArray(mailContacts.id, participantIds));
      title = [...new Set(names.map((n) => (n.name ?? "").split(" ")[0]).filter(Boolean))].join(", ");
    } else {
      key = `p:${participantIds[0]}`;
      kind = "person";
      contactId = participantIds[0];
      const [c] = await db.select({ name: mailContacts.name, a: mailContacts.primaryAddress }).from(mailContacts).where(eq(mailContacts.id, contactId));
      title = displayName(c?.name, c?.a ?? "");
    }
  }
  const last = msgs[msgs.length - 1].date;
  const [conv] = await db
    .insert(mailConversations)
    .values({ key, kind, title, contactId, participantIds, lastMessageAt: last })
    .onConflictDoUpdate({
      target: mailConversations.key,
      set: { lastMessageAt: sql`greatest(${mailConversations.lastMessageAt}, excluded.last_message_at)` },
    })
    .returning({ id: mailConversations.id });
  await db.update(mailThreads).set({ conversationId: conv.id }).where(eq(mailThreads.id, threadId));
  await db.update(mailMessages).set({ conversationId: conv.id }).where(eq(mailMessages.threadId, threadId));
  return conv.id;
}

/* ---------- Thread aggregates + boxes ---------- */

export async function refreshThread(threadId: number, ctx: EngineContext) {
  const msgs = await db
    .select()
    .from(mailMessages)
    .where(eq(mailMessages.threadId, threadId))
    .orderBy(asc(mailMessages.date), asc(mailMessages.id));
  if (!msgs.length) {
    await db.delete(mailThreads).where(eq(mailThreads.id, threadId));
    return;
  }
  const visible = msgs.filter((m) => m.folder !== "drafts" && m.folder !== "trash");
  const last = visible[visible.length - 1] ?? msgs[msgs.length - 1];
  await db
    .update(mailThreads)
    .set({ lastMessageAt: last.date, messageCount: visible.length || msgs.length, subject: baseSubject(msgs[0].subject) || msgs[0].subject })
    .where(eq(mailThreads.id, threadId));
  await conversationForThread(threadId, ctx);
  await classifyMessages(msgs, ctx, last.id);
}

type MsgRow = typeof mailMessages.$inferSelect;

/** Rule-based box memberships for these messages (keeps AI / user memberships). */
export async function classifyMessages(msgs: MsgRow[], ctx: EngineContext, lastIdOfThread?: number) {
  if (!msgs.length) return;
  const ids = msgs.map((m) => m.id);
  const rows: (typeof mailBoxMemberships.$inferInsert)[] = [];
  for (const m of msgs) {
    if (m.folder === "trash" || m.folder === "spam" || m.folder === "drafts") continue;
    const assigned = assignBoxes(
      ctx.smartBoxes,
      {
        accountId: m.accountId,
        fromAddress: m.fromAddress,
        to: m.to,
        cc: m.cc,
        subject: m.subject,
        text: m.text,
        headers: m.headers,
        hasAttachments: m.hasAttachments,
        date: m.date,
        fromMe: m.fromMe,
        toMe: m.toMe,
        isNoreply: m.isNoreply,
        listId: m.listId,
        listUnsubscribe: m.listUnsubscribe,
        iWroteLast: m.fromMe && (lastIdOfThread === undefined || lastIdOfThread === m.id),
      },
      ctx,
    );
    for (const a of assigned) rows.push({ messageId: m.id, boxId: a.boxId, source: "rule", reason: a.reason });
  }
  await db.transaction(async (tx) => {
    await tx.delete(mailBoxMemberships).where(and(inArray(mailBoxMemberships.messageId, ids), eq(mailBoxMemberships.source, "rule")));
    if (rows.length) await tx.insert(mailBoxMemberships).values(rows).onConflictDoNothing();
  });
}

/* ---------- Upsert ---------- */

export type IncomingMeta = {
  remoteId: string;
  folder: MailFolder;
  labels: string[];
  providerThreadId?: string | null;
  flags: { seen: boolean; flagged: boolean; answered: boolean };
};

/**
 * Inserts a parsed message (or updates flags/folder if it already exists) and
 * keeps thread, conversation and box memberships in step. Returns the message id.
 */
export async function upsertMessage(
  accountId: number,
  meta: IncomingMeta,
  m: NormalizedMessage,
  ctx: EngineContext,
  opts: { sentBy?: "user" | "claude_mcp"; pending?: boolean; refresh?: boolean } = {},
): Promise<number> {
  const [existing] = await db
    .select({ id: mailMessages.id, threadId: mailMessages.threadId })
    .from(mailMessages)
    .where(and(eq(mailMessages.accountId, accountId), eq(mailMessages.remoteId, meta.remoteId)));
  if (existing) {
    await db
      .update(mailMessages)
      .set({ folder: meta.folder, labels: meta.labels, seen: meta.flags.seen, flagged: meta.flags.flagged, answered: meta.flags.answered })
      .where(eq(mailMessages.id, existing.id));
    if (existing.threadId && opts.refresh !== false) await refreshThread(existing.threadId, ctx);
    return existing.id;
  }

  // Our own pending copy (sent from the dashboard) or a moved message: adopt the row.
  if (m.messageIdHeader) {
    const [local] = await db
      .select({ id: mailMessages.id, threadId: mailMessages.threadId })
      .from(mailMessages)
      .where(and(eq(mailMessages.accountId, accountId), eq(mailMessages.messageIdHeader, m.messageIdHeader), like(mailMessages.remoteId, "local:%")));
    if (local) {
      await db
        .update(mailMessages)
        .set({ remoteId: meta.remoteId, folder: meta.folder, labels: meta.labels, seen: true, pending: false })
        .where(eq(mailMessages.id, local.id));
      return local.id;
    }
  }

  const fromMe = ctx.myAddresses.has(m.from.address);
  const toMe = m.to.some((a) => ctx.myAddresses.has(a.address));
  const ccMe = m.cc.some((a) => ctx.myAddresses.has(a.address));
  const fromContactId = m.from.address
    ? await ensureContact(m.from.address, m.from.name, m.listId ? "list" : m.isNoreply ? "noreply" : "person")
    : null;

  let threadId = await findThread(accountId, m, meta.providerThreadId);
  if (!threadId) {
    const [t] = await db
      .insert(mailThreads)
      .values({ accountId, providerThreadId: meta.providerThreadId ?? null, subject: baseSubject(m.subject), lastMessageAt: m.date })
      .returning({ id: mailThreads.id });
    threadId = t.id;
  } else if (meta.providerThreadId) {
    await db.update(mailThreads).set({ providerThreadId: meta.providerThreadId }).where(and(eq(mailThreads.id, threadId), sql`${mailThreads.providerThreadId} is null`));
  }

  const [row] = await db
    .insert(mailMessages)
    .values({
      accountId,
      remoteId: meta.remoteId,
      folder: meta.folder,
      labels: meta.labels,
      messageIdHeader: m.messageIdHeader,
      inReplyTo: m.inReplyTo,
      references: m.references,
      threadId,
      fromAddress: m.from.address,
      fromName: m.from.name ?? null,
      fromContactId,
      to: m.to,
      cc: m.cc,
      bcc: m.bcc,
      replyTo: m.replyTo,
      date: m.date,
      subject: m.subject,
      text: m.text,
      html: m.html,
      snippet: m.snippet,
      quotedFrom: m.quotedFrom,
      signatureFrom: m.signatureFrom,
      hasRemoteImages: m.hasRemoteImages,
      seen: meta.flags.seen || fromMe,
      flagged: meta.flags.flagged,
      answered: meta.flags.answered,
      fromMe,
      toMe,
      ccMe,
      listId: m.listId,
      listUnsubscribe: m.listUnsubscribe,
      isNoreply: m.isNoreply,
      headers: m.headers,
      hasAttachments: m.attachments.some((a) => !a.inline),
      attachments: [],
      sentBy: opts.sentBy ?? null,
      pending: opts.pending ?? false,
    })
    .onConflictDoNothing()
    .returning({ id: mailMessages.id });
  if (!row) {
    const [again] = await db.select({ id: mailMessages.id }).from(mailMessages).where(and(eq(mailMessages.accountId, accountId), eq(mailMessages.remoteId, meta.remoteId)));
    return again.id;
  }

  if (m.attachments.length) await storeAttachments(accountId, row.id, m, ctx.settings.sync.maxAttachmentMb);
  if (opts.refresh !== false) await refreshThread(threadId, ctx);
  return row.id;
}

async function storeAttachments(accountId: number, messageId: number, m: NormalizedMessage, maxMb: number) {
  const out: MailAttachment[] = [];
  for (const [idx, a] of m.attachments.entries()) {
    let key: string | null = null;
    if (a.size <= maxMb * 1024 * 1024) {
      const k = attachmentKey(accountId, messageId, idx, a.filename);
      try {
        await putObject(k, a.content, a.contentType);
        key = k;
      } catch (e) {
        console.warn("[mail] attachment upload failed", e instanceof Error ? e.message : e);
      }
    }
    out.push({ idx, filename: a.filename, contentType: a.contentType, size: a.size, key, inline: a.inline });
  }
  await db.update(mailMessages).set({ attachments: out }).where(eq(mailMessages.id, messageId));
}

/** Latest message per thread helper used by several views. */
export async function latestInThread(threadId: number) {
  const [m] = await db.select().from(mailMessages).where(eq(mailMessages.threadId, threadId)).orderBy(desc(mailMessages.date)).limit(1);
  return m;
}
