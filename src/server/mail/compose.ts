import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, mailActivity, mailMessages, mailOutbox, type MailAddress, type OutboxPayload } from "@/db/schema/mail";
import { domainOf, normalizeAddress } from "./addresses";
import { loadContext } from "./context";
import { refreshThread, upsertMessage } from "./ingest";
import { appendSignature, newMessageId, replySubject } from "./mime";
import { detectQuotes, makeSnippet, newText } from "./quotes";
import { getMailSettings } from "./settings";
import type { Actor } from "./actions";

export const UNDO_SECONDS = 10;

export type ComposeRequest = {
  accountId: number;
  to: MailAddress[];
  cc?: MailAddress[];
  bcc?: MailAddress[];
  subject: string;
  text: string;
  html?: string | null;
  /** Reply to this message: sets In-Reply-To / References and the thread. */
  replyToMessageId?: number | null;
  attachments?: OutboxPayload["attachments"];
  /** Send later. */
  sendAt?: Date | null;
  /** Replace this draft (outbox id). */
  draftId?: number | null;
  addSignature?: boolean;
};

export type SendWarning = { kind: "many_recipients" | "external_from_work"; message: string };

function clean(list: MailAddress[] | undefined): MailAddress[] {
  const seen = new Set<string>();
  return (list ?? [])
    .map((a) => ({ address: normalizeAddress(a.address), ...(a.name ? { name: a.name } : {}) }))
    .filter((a) => /^[^@\s]+@[^@\s]+$/.test(a.address) && !seen.has(a.address) && (seen.add(a.address), true));
}

/** Warnings shown before sending (> 10 recipients, external domains from the work account). */
export async function sendWarnings(req: Pick<ComposeRequest, "accountId" | "to" | "cc" | "bcc">): Promise<SendWarning[]> {
  const s = await getMailSettings();
  const all = [...clean(req.to), ...clean(req.cc), ...clean(req.bcc)];
  const out: SendWarning[] = [];
  if (s.sending.confirmManyRecipients && all.length > 10) out.push({ kind: "many_recipients", message: `This goes to ${all.length} people.` });
  if (s.sending.warnExternalFromWork) {
    const [acc] = await db.select({ isWork: mailAccounts.isWork, address: mailAccounts.address }).from(mailAccounts).where(eq(mailAccounts.id, req.accountId));
    if (acc?.isWork) {
      const own = domainOf(acc.address);
      const ext = [...new Set(all.map((a) => domainOf(a.address)).filter((d) => d && d !== own))];
      if (ext.length) out.push({ kind: "external_from_work", message: `External domains from your work account: ${ext.join(", ")}` });
    }
  }
  return out;
}

async function buildPayload(req: ComposeRequest, kind: "send" | "draft") {
  const [acc] = await db.select().from(mailAccounts).where(eq(mailAccounts.id, req.accountId));
  if (!acc) throw new Error("Unknown account");
  let inReplyTo: string | null = null;
  let references: string[] = [];
  let threadId: number | null = null;
  let subject = req.subject.trim();
  if (req.replyToMessageId) {
    const [parent] = await db
      .select({ mid: mailMessages.messageIdHeader, refs: mailMessages.references, threadId: mailMessages.threadId, subject: mailMessages.subject })
      .from(mailMessages)
      .where(eq(mailMessages.id, req.replyToMessageId));
    if (parent) {
      inReplyTo = parent.mid;
      references = [...parent.refs, ...(parent.mid ? [parent.mid] : [])].slice(-20);
      threadId = parent.threadId;
      if (!subject) subject = replySubject(parent.subject);
    }
  }
  const signed = req.addSignature === false || kind === "draft" ? { text: req.text, html: req.html ?? null } : appendSignature(req.text, req.html, acc.signature);
  const payload: OutboxPayload = {
    to: clean(req.to),
    cc: clean(req.cc),
    bcc: clean(req.bcc),
    subject,
    text: signed.text,
    html: signed.html ?? undefined,
    inReplyTo,
    references,
    messageId: newMessageId(acc.address),
    threadId,
    attachments: req.attachments ?? [],
  };
  return { acc, payload };
}

async function insertLocalCopy(accountId: number, outboxId: number, p: OutboxPayload, folder: "sent" | "drafts", acc: { address: string; displayName: string | null }, sentBy: Actor) {
  const ctx = await loadContext();
  const q = detectQuotes(p.text);
  const id = await upsertMessage(
    accountId,
    { remoteId: `local:${folder === "sent" ? "o" : "d"}${outboxId}`, folder, labels: [], flags: { seen: true, flagged: false, answered: false } },
    {
      messageIdHeader: p.messageId,
      inReplyTo: p.inReplyTo ?? null,
      references: p.references ?? [],
      from: { address: acc.address, ...(acc.displayName ? { name: acc.displayName } : {}) },
      to: p.to,
      cc: p.cc ?? [],
      bcc: p.bcc ?? [],
      replyTo: [],
      date: new Date(),
      subject: p.subject,
      text: p.text,
      html: p.html ?? null,
      hasRemoteImages: false,
      snippet: makeSnippet(newText(p.text, q)),
      quotedFrom: q.quotedFrom,
      signatureFrom: q.signatureFrom,
      listId: null,
      listUnsubscribe: null,
      isNoreply: false,
      headers: {},
      attachments: [],
    },
    ctx,
    // Only a send is "Sending…"; a draft is just a draft (MAIL-14).
    { pending: folder === "sent", sentBy },
  );
  if (p.attachments?.length)
    await db
      .update(mailMessages)
      .set({
        hasAttachments: true,
        attachments: p.attachments.map((a, idx) => ({ idx, filename: a.filename, contentType: a.contentType, size: a.size, key: a.key })),
      })
      .where(eq(mailMessages.id, id));
  return id;
}

/**
 * Sends through the outbox: a local copy appears at once, the worker sends after
 * the undo window (or at `sendAt`). Returns ids for undo.
 */
export async function queueSend(req: ComposeRequest, actor: Actor = "user") {
  const settings = await getMailSettings();
  const { acc, payload } = await buildPayload(req, "send");
  if (!payload.to.length && !payload.cc?.length && !payload.bcc?.length) throw new Error("Add at least one recipient.");
  const undo = settings.sending.undoSend ? UNDO_SECONDS * 1000 : 0;
  const later = settings.sending.sendLater && req.sendAt && req.sendAt.getTime() > Date.now() ? req.sendAt : null;
  const sendAt = later ?? new Date(Date.now() + undo);
  const [ob] = await db
    .insert(mailOutbox)
    .values({ kind: "send", accountId: acc.id, payload, sendAt, createdBy: actor })
    .returning({ id: mailOutbox.id });
  const messageId = await insertLocalCopy(acc.id, ob.id, payload, "sent", acc, actor);
  await db.update(mailOutbox).set({ localMessageId: messageId }).where(eq(mailOutbox.id, ob.id));
  if (req.draftId) await discardDraft(req.draftId);
  if (actor === "claude_mcp")
    await db.insert(mailActivity).values({ text: `Mail "${payload.subject}" sent by Claude · MCP`, actor, messageId });
  return { outboxId: ob.id, messageId, sendAt, threadId: payload.threadId };
}

/** Undo send: only while the outbox row is still pending. */
export async function undoSend(outboxId: number): Promise<boolean> {
  const [row] = await db
    .update(mailOutbox)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(mailOutbox.id, outboxId), eq(mailOutbox.status, "pending"), eq(mailOutbox.kind, "send")))
    .returning({ localMessageId: mailOutbox.localMessageId });
  if (!row) return false;
  if (row.localMessageId) {
    const [m] = await db.delete(mailMessages).where(eq(mailMessages.id, row.localMessageId)).returning({ t: mailMessages.threadId });
    if (m?.t) await refreshThread(m.t, await loadContext());
  }
  return true;
}

/** Create or update a draft: local copy in Drafts + provider Drafts via the outbox. */
export async function saveDraft(req: ComposeRequest, actor: Actor = "user") {
  if (req.draftId) {
    const [existing] = await db.select().from(mailOutbox).where(and(eq(mailOutbox.id, req.draftId), eq(mailOutbox.kind, "draft")));
    if (existing && existing.status !== "cancelled") {
      const { payload } = await buildPayload(req, "draft");
      payload.messageId = existing.payload?.messageId ?? payload.messageId;
      await db
        .update(mailOutbox)
        .set({ payload, accountId: req.accountId, status: "pending", sendAt: new Date(), updatedAt: new Date() })
        .where(eq(mailOutbox.id, existing.id));
      if (existing.localMessageId)
        await db
          .update(mailMessages)
          .set({ subject: payload.subject, text: payload.text, html: payload.html ?? null, to: payload.to, cc: payload.cc ?? [], bcc: payload.bcc ?? [], snippet: makeSnippet(payload.text), date: new Date() })
          .where(eq(mailMessages.id, existing.localMessageId));
      return { draftId: existing.id, messageId: existing.localMessageId, threadId: payload.threadId };
    }
  }
  const { acc, payload } = await buildPayload(req, "draft");
  const [ob] = await db.insert(mailOutbox).values({ kind: "draft", accountId: acc.id, payload, createdBy: actor }).returning({ id: mailOutbox.id });
  const messageId = await insertLocalCopy(acc.id, ob.id, payload, "drafts", acc, actor);
  await db.update(mailOutbox).set({ localMessageId: messageId }).where(eq(mailOutbox.id, ob.id));
  if (actor === "claude_mcp") await db.insert(mailActivity).values({ text: `Draft "${payload.subject}" created by Claude · MCP`, actor, messageId });
  return { draftId: ob.id, messageId, threadId: payload.threadId };
}

export async function discardDraft(draftId: number) {
  const [row] = await db
    .update(mailOutbox)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(mailOutbox.id, draftId), eq(mailOutbox.kind, "draft")))
    .returning();
  if (!row) return;
  if (row.localMessageId) await db.delete(mailMessages).where(eq(mailMessages.id, row.localMessageId));
  if (row.remoteDraftId) await db.insert(mailOutbox).values({ kind: "action", accountId: row.accountId, action: { op: "deleteDraft", draftId: row.remoteDraftId } });
}

/** Drafts for the compose panel (open existing draft). */
export async function getDraft(draftId: number) {
  const [row] = await db.select().from(mailOutbox).where(and(eq(mailOutbox.id, draftId), eq(mailOutbox.kind, "draft")));
  return row ?? null;
}

export async function draftIdForMessage(messageId: number) {
  const [row] = await db.select({ id: mailOutbox.id }).from(mailOutbox).where(and(eq(mailOutbox.localMessageId, messageId), inArray(mailOutbox.status, ["pending", "sent", "failed"])));
  return row?.id ?? null;
}
