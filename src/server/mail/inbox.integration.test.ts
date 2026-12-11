// Inbox counts, unread, search escaping and "Waiting for reply" against a real Postgres
// (mail QA round 2: MAIL-6, MAIL-9, MAIL-27, MAIL-29, MAIL-32). No provider, mail goes in through applyPull.
//   MAIL_DB_IT=1 pnpm vitest run src/server/mail/inbox.integration.test.ts
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { mailMessages } from "@/db/schema/mail";
import { markThreadsUnread, setSeen } from "./actions";
import { createAccount, removeAccount } from "./accounts";
import type { RemoteMessage } from "./connectors/types";
import { loadContext } from "./context";
import { listConversations } from "./conversations";
import { boxCounts, listMail } from "./list";
import { applyPull } from "./sync";

const tag = Date.now().toString(36);
const me = `me-${tag}@it.test`;
const lena = `lena-${tag}@it.test`;
const day = 86_400_000;
let accountId = 0;

function raw(o: { id: string; from: string; to: string; subject: string; ago: number; replyTo?: string; folder?: "inbox" | "sent"; seen?: boolean }): RemoteMessage {
  const headers = [
    `Message-ID: <${o.id}-${tag}@it.test>`,
    `From: ${o.from}`,
    `To: ${o.to}`,
    `Subject: ${o.subject}`,
    `Date: ${new Date(Date.now() - o.ago).toUTCString()}`,
    ...(o.replyTo ? [`In-Reply-To: <${o.replyTo}-${tag}@it.test>`, `References: <${o.replyTo}-${tag}@it.test>`] : []),
  ];
  return {
    remoteId: `${o.id}-${tag}`,
    folder: o.folder ?? "inbox",
    labels: [],
    flags: { seen: o.seen ?? false, flagged: false, answered: false },
    raw: Buffer.from(`${headers.join("\r\n")}\r\n\r\nbody of ${o.id}`),
  };
}

async function pull(msgs: RemoteMessage[]) {
  await applyPull(accountId, { added: msgs, changed: [], removed: [], state: {}, more: false }, await loadContext());
}

const threadOf = async (id: string) =>
  (await db.select({ t: mailMessages.threadId }).from(mailMessages).where(eq(mailMessages.remoteId, `${id}-${tag}`)))[0].t!;

describe.skipIf(!process.env.MAIL_DB_IT)("inbox counts and search (db)", () => {
  beforeAll(async () => {
    accountId = await createAccount({
      provider: "gmail",
      method: "gmail_api",
      address: me,
      credentials: { kind: "oauth", accessToken: "x", refreshToken: "y", expiresAt: Date.now() + 3600_000 },
    });
    await pull([
      raw({ id: "a1", from: `Lena <${lena}>`, to: me, subject: "Atlas", ago: 3 * 3600_000 }),
      raw({ id: "a2", from: `Lena <${lena}>`, to: me, subject: "Re: Atlas", ago: 2 * 3600_000, replyTo: "a1" }),
      raw({ id: "a3", from: `Lena <${lena}>`, to: me, subject: "Re: Atlas", ago: 3600_000, replyTo: "a2" }),
      raw({ id: "p1", from: `Shop <${lena}>`, to: me, subject: "50%% off today", ago: 3600_000, seen: true }),
      raw({ id: "w1", from: me, to: lena, subject: "Waiting one", ago: 5 * day, folder: "sent", seen: true }),
      raw({ id: "w2", from: me, to: me, subject: "Note to self", ago: 5 * day, folder: "sent", seen: true }),
    ]);
  });
  afterAll(async () => {
    if (accountId) await removeAccount(accountId);
  });

  it("unread counts are threads, not messages (MAIL-6)", async () => {
    const acc = (await boxCounts()).accounts.find((a) => a.id === accountId)!;
    expect(acc.unread).toBe(1); // a1–a3 are one thread
  });

  it("U marks only the newest incoming message unread (MAIL-27)", async () => {
    const t = await threadOf("a1");
    const ids = (await db.select({ id: mailMessages.id }).from(mailMessages).where(eq(mailMessages.threadId, t))).map((r) => r.id);
    await setSeen(ids, true);
    expect(await markThreadsUnread([t])).toBe(1);
    const unread = await db
      .select({ remoteId: mailMessages.remoteId })
      .from(mailMessages)
      .where(and(eq(mailMessages.threadId, t), eq(mailMessages.seen, false)));
    expect(unread.map((u) => u.remoteId)).toEqual([`a3-${tag}`]);
  });

  it("%% and other wildcards are matched literally (MAIL-32)", async () => {
    const pct = await listMail({ q: "%%", account: accountId });
    expect(pct.rows.map((r) => r.subject)).toEqual(["50%% off today"]);
    const quotes = await listMail({ q: "''", account: accountId });
    expect(quotes.rows).toHaveLength(0);
    const people = await listConversations({ q: "%%", limit: 300 });
    expect(people.some((c) => c.title.toLowerCase().includes("lena"))).toBe(false);
    const under = await listConversations({ q: "__", limit: 300 });
    expect(under.some((c) => c.title.toLowerCase().includes("lena"))).toBe(false);
  });

  it("Waiting for reply: only my unanswered mail to someone else (MAIL-29)", async () => {
    const waiting = async () => (await listMail({ box: "waiting", account: accountId })).rows.map((r) => r.subject);
    expect(await waiting()).toEqual(["Waiting one"]);
    // Lena answers: the thread leaves Waiting even though the old membership is still there.
    await pull([raw({ id: "w1r", from: lena, to: me, subject: "Re: Waiting one", ago: day, replyTo: "w1" })]);
    expect(await waiting()).toEqual([]);
  });
});
