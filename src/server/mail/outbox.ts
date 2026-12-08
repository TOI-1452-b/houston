import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, mailActivity, mailMessages, mailOutbox, type MailFolder } from "@/db/schema/mail";
import { connectorFor } from "./accounts";
import { MailConnectError, type MailConnector } from "./connectors/types";
import { buildMime } from "./mime";
import { getObject } from "./storage";

const MAX_ATTEMPTS = 5;

type OutboxRow = typeof mailOutbox.$inferSelect;

async function mimeFor(row: OutboxRow, keepBcc: boolean) {
  const p = row.payload!;
  const [acc] = await db.select({ address: mailAccounts.address, displayName: mailAccounts.displayName }).from(mailAccounts).where(eq(mailAccounts.id, row.accountId));
  const attachments = [];
  for (const a of p.attachments ?? []) {
    const obj = await getObject(a.key);
    attachments.push({ filename: a.filename, contentType: a.contentType, content: obj.body });
  }
  const raw = await buildMime(
    {
      from: { address: acc.address, ...(acc.displayName ? { name: acc.displayName } : {}) },
      to: p.to,
      cc: p.cc,
      bcc: p.bcc,
      subject: p.subject,
      text: p.text,
      html: p.html,
      messageId: p.messageId,
      inReplyTo: p.inReplyTo,
      references: p.references,
      attachments,
    },
    { keepBcc },
  );
  return { raw, from: acc.address };
}

async function providerThreadIdFor(threadId: number | null | undefined) {
  if (!threadId) return null;
  const rows = (await db.execute(sql`select provider_thread_id from mail_threads where id = ${threadId}`)) as unknown as { provider_thread_id: string | null }[];
  return rows[0]?.provider_thread_id ?? null;
}

async function process(row: OutboxRow, connector: MailConnector | null) {
  if (row.kind === "send") {
    const p = row.payload!;
    let remoteId: string | null = null;
    if (connector) {
      // Gmail API / Graph take recipients from the headers (Bcc must stay); SMTP uses the envelope.
      const { raw, from } = await mimeFor(row, connector.method === "gmail_api" || connector.method === "graph");
      const res = await connector.send(raw, {
        from,
        recipients: [...p.to, ...(p.cc ?? []), ...(p.bcc ?? [])].map((a) => a.address),
        providerThreadId: await providerThreadIdFor(p.threadId),
      });
      remoteId = res.remoteId ?? null;
    }
    if (row.localMessageId) {
      const set: Partial<typeof mailMessages.$inferInsert> = { pending: false };
      if (remoteId) set.remoteId = remoteId;
      await db.update(mailMessages).set(set).where(eq(mailMessages.id, row.localMessageId));
    }
    if (p.inReplyTo)
      await db.update(mailMessages).set({ answered: true }).where(and(eq(mailMessages.accountId, row.accountId), eq(mailMessages.messageIdHeader, p.inReplyTo)));
    return {};
  }
  if (row.kind === "draft") {
    if (!connector) return {};
    const { raw } = await mimeFor(row, true);
    const res = await connector.saveDraft(raw, row.remoteDraftId);
    return { remoteDraftId: res.draftId };
  }
  // action
  if (!connector) return {};
  const a = row.action ?? {};
  const remoteIds = (a.remoteIds as string[] | undefined) ?? [];
  switch (a.op) {
    case "flags":
      await connector.setFlags(remoteIds, {
        ...(typeof a.seen === "boolean" ? { seen: a.seen } : {}),
        ...(typeof a.flagged === "boolean" ? { flagged: a.flagged } : {}),
      });
      break;
    case "move": {
      const map = await connector.move(remoteIds, a.folder as MailFolder);
      if (map)
        for (const [from, to] of Object.entries(map))
          await db.update(mailMessages).set({ remoteId: to }).where(and(eq(mailMessages.accountId, row.accountId), eq(mailMessages.remoteId, from)));
      break;
    }
    case "trash":
      await connector.trash(remoteIds);
      break;
    case "deleteDraft":
      await connector.deleteDraft(String(a.draftId));
      break;
  }
  return {};
}

/** Drains due outbox rows. Called by the worker every few seconds. */
export async function processOutbox(limit = 20) {
  const due = await db
    .update(mailOutbox)
    .set({ status: "sending", updatedAt: new Date() })
    .where(
      inArray(
        mailOutbox.id,
        db
          .select({ id: mailOutbox.id })
          .from(mailOutbox)
          .where(and(eq(mailOutbox.status, "pending"), lte(mailOutbox.sendAt, new Date())))
          .orderBy(asc(mailOutbox.sendAt))
          .limit(limit),
      ),
    )
    .returning();
  const connectors = new Map<number, MailConnector | null>();
  let done = 0;
  for (const row of due) {
    try {
      if (!connectors.has(row.accountId)) connectors.set(row.accountId, await connectorFor(row.accountId));
      const extra = await process(row, connectors.get(row.accountId) ?? null);
      await db
        .update(mailOutbox)
        .set({ status: "sent", lastError: null, updatedAt: new Date(), ...extra })
        .where(and(eq(mailOutbox.id, row.id), eq(mailOutbox.status, "sending")));
      done++;
    } catch (e) {
      const msg = e instanceof MailConnectError ? `${e.message} — ${e.hint}` : e instanceof Error ? e.message : String(e);
      const attempts = row.attempts + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      await db
        .update(mailOutbox)
        .set({
          status: failed ? "failed" : "pending",
          attempts,
          lastError: msg.slice(0, 500),
          sendAt: new Date(Date.now() + attempts * attempts * 30_000),
          updatedAt: new Date(),
        })
        .where(eq(mailOutbox.id, row.id));
      if (failed && row.kind === "send")
        await db.insert(mailActivity).values({ text: `Sending "${row.payload?.subject ?? ""}" failed: ${msg.slice(0, 200)}`, actor: "system", messageId: row.localMessageId });
    }
  }
  for (const c of connectors.values()) await c?.close?.().catch(() => {});
  return done;
}

/** Outbox rows still in flight (UI: "Sending…" / failed). */
export async function outboxStatus() {
  return db
    .select({ id: mailOutbox.id, kind: mailOutbox.kind, status: mailOutbox.status, sendAt: mailOutbox.sendAt, lastError: mailOutbox.lastError, subject: sql<string>`${mailOutbox.payload}->>'subject'` })
    .from(mailOutbox)
    .where(and(inArray(mailOutbox.kind, ["send"]), inArray(mailOutbox.status, ["pending", "sending", "failed"])));
}
