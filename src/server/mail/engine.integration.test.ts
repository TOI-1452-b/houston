// End-to-end engine test: GreenMail (IMAP/SMTP) + the local Postgres + RustFS.
//   docker compose -f docker-compose.dev.yml --profile mailtest up -d greenmail
//   MAIL_IT=1 pnpm vitest run src/server/mail/engine.integration.test.ts
// Connect → sync (attachment to RustFS) → reply (outbox, SMTP, Sent copy adopted,
// threading headers at the recipient) → draft in provider Drafts → archive.
import { and, eq, like } from "drizzle-orm";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { mailMessages, mailOutbox, mailThreads } from "@/db/schema/mail";
import { archive } from "./actions";
import { createAccount, removeAccount } from "./accounts";
import { queueSend, saveDraft } from "./compose";
import { newMessageId } from "./mime";
import { processOutbox } from "./outbox";
import { syncAccount } from "./sync";

const host = process.env.MAIL_IT_HOST ?? "127.0.0.1";
const tag = Date.now().toString(36);
const me = `me-${tag}@e2e.test`;
const lena = `lena-${tag}@e2e.test`;
const creds = { kind: "password" as const, user: me, pass: "x", imapHost: host, imapPort: 3143, imapSecure: false, smtpHost: host, smtpPort: 3025, smtpSecure: false, allowSelfSigned: true };
let accountId = 0;

async function drain() {
  await db.update(mailOutbox).set({ sendAt: new Date() }).where(and(eq(mailOutbox.accountId, accountId), eq(mailOutbox.status, "pending")));
  await processOutbox(50);
}

describe.skipIf(!process.env.MAIL_IT)("mail engine against GreenMail", () => {
  afterAll(async () => {
    if (accountId) await removeAccount(accountId);
  });

  it("syncs, replies with correct threading, saves drafts and archives", async () => {
    accountId = await createAccount({ provider: "imap", method: "imap_password", address: me, credentials: creds });
    const firstId = newMessageId(lena);
    await nodemailer
      .createTransport({ host, port: 3025, secure: false, ignoreTLS: true })
      .sendMail({ from: `Lena E2E <${lena}>`, to: me, subject: "E2E data room", text: "Can you confirm access by Friday?\n\nThanks, Lena", messageId: firstId, attachments: [{ filename: "index.txt", content: "folders 1-4" }] });

    expect((await syncAccount(accountId)) as { added: number }).toMatchObject({ added: 1 });
    const [inc] = await db.select().from(mailMessages).where(and(eq(mailMessages.accountId, accountId), eq(mailMessages.messageIdHeader, firstId)));
    expect(inc.folder).toBe("inbox");
    expect(inc.attachments[0].key).toBeTruthy();

    const sent = await queueSend({ accountId, to: [{ address: lena }], subject: "", text: "Confirmed, folders 1-4.", replyToMessageId: inc.id });
    await drain();
    const [ob] = await db.select().from(mailOutbox).where(eq(mailOutbox.id, sent.outboxId));
    expect(ob.status).toBe("sent");

    await saveDraft({ accountId, to: [{ address: lena }], subject: "Draft E2E", text: "draft body" });
    await drain();
    await syncAccount(accountId);

    const rows = await db.select().from(mailMessages).where(eq(mailMessages.accountId, accountId));
    expect(rows.find((r) => r.folder === "sent")?.threadId).toBe(inc.threadId);
    expect(rows.find((r) => r.folder === "drafts")?.remoteId).toMatch(/^Drafts:/);
    expect(rows.filter((r) => r.remoteId.startsWith("local:"))).toHaveLength(0);
    expect(rows.find((r) => r.id === inc.id)?.answered).toBe(true);
    const [th] = await db.select().from(mailThreads).where(eq(mailThreads.id, inc.threadId!));
    expect(th.messageCount).toBe(2);

    // The recipient's client sees a properly threaded reply.
    const lc = new ImapFlow({ host, port: 3143, secure: false, auth: { user: lena, pass: "x" }, logger: false, tls: { rejectUnauthorized: false } });
    await lc.connect();
    await lc.mailboxOpen("INBOX");
    const got: string[] = [];
    for await (const m of lc.fetch("1:*", { headers: ["in-reply-to"] })) got.push(m.headers?.toString() ?? "");
    await lc.logout();
    expect(got.join("\n")).toContain(firstId);

    await archive({ threadIds: [inc.threadId!] });
    await drain();
    await syncAccount(accountId);
    const [after] = await db.select().from(mailMessages).where(eq(mailMessages.id, inc.id));
    expect(after.folder).toBe("archive");
    expect(after.remoteId).toMatch(/^Archive:/);
    expect(await db.select().from(mailMessages).where(and(eq(mailMessages.accountId, accountId), like(mailMessages.remoteId, "INBOX:%")))).toHaveLength(0);
  }, 60_000);
});
