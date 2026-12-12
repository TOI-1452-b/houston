import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mailBoxes, mailBoxMemberships, mailClassified, mailConversations, mailMessages, mailThreads } from "@/db/schema/mail";
import { getSetting } from "@/lib/settings";
import { newText, summaryFinished } from "./quotes";

/**
 * ✦ features (VITA-128..130). Only run with an Anthropic key; everything else is
 * hidden in the UI when `aiAvailable()` is false.
 * Classification uses Claude Haiku (ticket); summaries and drafts use Claude Opus at low effort.
 */
export const CLASSIFY_MODEL = "claude-haiku-5-5";
export const WRITE_MODEL = "claude-opus-5-5";

/** USD per million tokens [input, output]. */
const PRICES: Record<string, [number, number]> = { [CLASSIFY_MODEL]: [0.1, 0.5], [WRITE_MODEL]: [4, 20] };

export class AiUnavailable extends Error {}

/* ---------- Daily cost guard (shared with the urgency engine: same setting keys) ---------- */

const today = () => new Date().toISOString().slice(0, 10);
export const AI_BUDGET_KEY = "ai.dailyBudgetUsd";
export const aiSpendKey = (day = today()) => `ai.spend.${day}`;

export async function aiBudget() {
  const [budget, spent] = await Promise.all([getSetting<number>(AI_BUDGET_KEY, 1), getSetting<number>(aiSpendKey(), 0)]);
  return { budget, spent, left: Math.max(0, budget - spent) };
}

async function recordSpend(model: string, usage: { input_tokens: number; output_tokens: number }) {
  const [i, o] = PRICES[model] ?? [4, 20];
  const cost = (usage.input_tokens * i + usage.output_tokens * o) / 1_000_000;
  // Atomic increment in the shared settings row.
  await db.execute(sql`
    insert into settings (key, value, secret) values (${aiSpendKey()}, to_jsonb(${cost}::float8), false)
    on conflict (key) do update set value = to_jsonb(coalesce((settings.value)::text::float8, 0) + ${cost}::float8), updated_at = now()
  `);
}

let cached: { key: string; client: Anthropic } | null = null;

async function client(): Promise<Anthropic> {
  const key = await getSetting<string | null>("anthropic.apiKey", null);
  if (!key) throw new AiUnavailable("Add your Anthropic API key in Settings › Email and API keys.");
  const { left } = await aiBudget();
  if (left <= 0) throw new AiUnavailable("The daily AI budget is used up. It resets at midnight (UTC).");
  if (cached?.key !== key) cached = { key, client: new Anthropic({ apiKey: key }) };
  return cached.client;
}

export async function aiAvailable(): Promise<boolean> {
  return !!(await getSetting<string | null>("anthropic.apiKey", null));
}

/**
 * One Claude call. With `complete`, an answer cut off at `max_tokens` is an error, so a
 * half sentence is never shown or cached (thinking counts against the same budget).
 */
async function write(system: string, user: string, maxTokens = 2000, opts: { complete?: boolean } = {}): Promise<string> {
  const c = await client();
  const res = await c.messages.create({
    model: WRITE_MODEL,
    max_tokens: maxTokens,
    output_config: { effort: "low" },
    system,
    messages: [{ role: "user", content: user }],
  });
  await recordSpend(WRITE_MODEL, res.usage);
  if (res.stop_reason === "refusal") throw new AiUnavailable("Claude declined this request.");
  if (opts.complete && res.stop_reason === "max_tokens") throw new AiUnavailable("The summary came back incomplete. Try again.");
  return res.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
}

/* ---------- Transcripts ---------- */

type Msg = { fromMe: boolean; fromName: string | null; fromAddress: string; date: Date; subject: string; text: string; quotedFrom: number | null; signatureFrom: number | null };

function transcript(msgs: Msg[], maxChars = 24_000): string {
  const parts = msgs.map(
    (m) => `[${m.date.toISOString().slice(0, 16).replace("T", " ")}] ${m.fromMe ? "Me" : m.fromName || m.fromAddress} — ${m.subject}\n${newText(m.text, m).slice(0, 3000)}`,
  );
  let out = parts.join("\n\n");
  while (out.length > maxChars && parts.length > 1) {
    parts.shift();
    out = "[earlier messages omitted]\n\n" + parts.join("\n\n");
  }
  return out;
}

const msgCols = {
  fromMe: mailMessages.fromMe,
  fromName: mailMessages.fromName,
  fromAddress: mailMessages.fromAddress,
  date: mailMessages.date,
  subject: mailMessages.subject,
  text: mailMessages.text,
  quotedFrom: mailMessages.quotedFrom,
  signatureFrom: mailMessages.signatureFrom,
};

/** ✦ Summary for threads with 3+ messages. Cached until a new mail arrives. */
export async function summarizeThread(threadId: number, force = false): Promise<string | null> {
  const [t] = await db.select().from(mailThreads).where(eq(mailThreads.id, threadId));
  if (!t) return null;
  if (!force && t.summary && summaryFinished(t.summary) && t.summaryAt && t.lastMessageAt && t.summaryAt >= t.lastMessageAt) return t.summary;
  const msgs = await db.select(msgCols).from(mailMessages).where(and(eq(mailMessages.threadId, threadId), sql`${mailMessages.folder} not in ('trash','drafts')`)).orderBy(mailMessages.date);
  if (msgs.length < 3) return null;
  const summary = await write(
    "You summarize email threads for the owner of the mailbox (\"me\"/\"you\"). Two or three sentences, plain text, no bullet points, no preamble. Say what is being asked of me, deadlines, and open questions.",
    transcript(msgs),
    1500,
    { complete: true },
  );
  await db.update(mailThreads).set({ summary, summaryAt: new Date() }).where(eq(mailThreads.id, threadId));
  return summary;
}

/** ✦ "Where you stand" for chats with 5+ messages. */
export async function whereYouStand(conversationId: number, force = false): Promise<string | null> {
  const [c] = await db.select().from(mailConversations).where(eq(mailConversations.id, conversationId));
  if (!c) return null;
  if (!force && c.summary && summaryFinished(c.summary) && c.summaryAt && c.lastMessageAt && c.summaryAt >= c.lastMessageAt) return c.summary;
  const msgs = await db
    .select(msgCols)
    .from(mailMessages)
    .where(and(eq(mailMessages.conversationId, conversationId), sql`${mailMessages.folder} not in ('trash','drafts','spam')`))
    .orderBy(desc(mailMessages.date))
    .limit(40);
  if (msgs.length < 5) return null;
  const summary = await write(
    "You write a short 'where you stand' note about an email relationship for the mailbox owner (address them as 'you'). Plain text, at most three sentences: what was agreed, what is still open, and what you promised to do. No preamble.",
    transcript(msgs.reverse()),
    1500,
    { complete: true },
  );
  await db.update(mailConversations).set({ summary, summaryAt: new Date() }).where(eq(mailConversations.id, conversationId));
  return summary;
}

/** ✦ Draft a reply (quick reply / chat composer / MCP draft_reply). */
export async function draftReply(opts: { threadId?: number; conversationId?: number; instruction?: string; current?: string }): Promise<string> {
  const where = opts.threadId ? eq(mailMessages.threadId, opts.threadId) : eq(mailMessages.conversationId, opts.conversationId ?? -1);
  const msgs = await db.select(msgCols).from(mailMessages).where(and(where, sql`${mailMessages.folder} not in ('trash','drafts','spam')`)).orderBy(desc(mailMessages.date)).limit(12);
  if (!msgs.length) throw new Error("Nothing to reply to.");
  return write(
    "You draft email replies in the mailbox owner's voice. Match the language and tone of the conversation (German or English). Write only the reply body: no subject, no greeting line explanations, no signature (it is added automatically). Keep it concise.",
    `Conversation (oldest first):\n\n${transcript(msgs.reverse())}\n\n${opts.instruction ? `What I want to say: ${opts.instruction}\n` : ""}${opts.current ? `My draft so far (improve it, keep my intent):\n${opts.current}\n` : ""}Write the reply.`,
    1500,
  );
}

export async function shorter(text: string): Promise<string> {
  return write("Rewrite the email draft shorter and clearer. Keep the language, meaning and tone. Output only the rewritten text.", text, 1000);
}

/** ✦ Suggested short replies for the chat composer. */
export async function suggestReplies(conversationId: number): Promise<string[]> {
  const msgs = await db.select(msgCols).from(mailMessages).where(and(eq(mailMessages.conversationId, conversationId), sql`${mailMessages.folder} not in ('trash','drafts','spam')`)).orderBy(desc(mailMessages.date)).limit(8);
  if (!msgs.length || msgs[0].fromMe) return [];
  const c = await client();
  const res = await c.messages.parse({
    model: WRITE_MODEL,
    max_tokens: 400,
    output_config: { effort: "low", format: zodOutputFormat(z.object({ replies: z.array(z.string()) })) },
    system: "Suggest two very short replies (max 8 words each) the mailbox owner could send next, in the conversation's language.",
    messages: [{ role: "user", content: transcript(msgs.reverse(), 8000) }],
  });
  await recordSpend(WRITE_MODEL, res.usage);
  return (res.parsed_output?.replies ?? []).slice(0, 2);
}

/* ---------- Prompt boxes (classification) ---------- */

export type ClassifyMail = { id: number; from: string; subject: string; body: string };
export type PromptBoxDef = { id: number; name: string; prompt: string; positives: string[]; negatives: string[] };

const classifySchema = z.object({
  results: z.array(z.object({ id: z.number(), box: z.number().nullable(), reason: z.string() })),
});

/** One Haiku call for up to ~50 mails. Only sender, subject and the first 500 characters are sent. */
export async function classifyBatch(mails: ClassifyMail[], boxes: PromptBoxDef[]): Promise<{ id: number; box: number | null; reason: string }[]> {
  if (!mails.length || !boxes.length) return [];
  const c = await client();
  const boxText = boxes
    .map(
      (b) =>
        `Box ${b.id} "${b.name}": ${b.prompt}` +
        (b.positives.length ? `\n  Examples that belong: ${b.positives.slice(0, 5).join(" | ")}` : "") +
        (b.negatives.length ? `\n  Corrections, do NOT put here: ${b.negatives.slice(0, 5).join(" | ")}` : ""),
    )
    .join("\n");
  const mailText = mails.map((m) => `#${m.id} From: ${m.from}\nSubject: ${m.subject}\n${m.body.slice(0, 500)}`).join("\n---\n");
  const res = await c.messages.parse({
    model: CLASSIFY_MODEL,
    max_tokens: 4000,
    output_config: { format: zodOutputFormat(classifySchema) },
    system:
      "You sort emails into the user's boxes. For each mail, return the id of the single best matching box, or null if none clearly fits. Be conservative. reason: one short line why.",
    messages: [{ role: "user", content: `Boxes:\n${boxText}\n\nMails:\n${mailText}` }],
  });
  await recordSpend(CLASSIFY_MODEL, res.usage);
  const valid = new Set(boxes.map((b) => b.id));
  return (res.parsed_output?.results ?? []).map((r) => ({ ...r, box: r.box != null && valid.has(r.box) ? r.box : null }));
}

async function examplesFor(boxIds: number[]) {
  const rows = boxIds.length
    ? await db
        .select({ boxId: mailBoxMemberships.boxId, rejected: mailBoxMemberships.rejected, source: mailBoxMemberships.source, subject: mailMessages.subject, from: mailMessages.fromAddress })
        .from(mailBoxMemberships)
        .innerJoin(mailMessages, eq(mailMessages.id, mailBoxMemberships.messageId))
        .where(and(inArray(mailBoxMemberships.boxId, boxIds), sql`(${mailBoxMemberships.rejected} or ${mailBoxMemberships.source} = 'user')`))
        .orderBy(desc(mailBoxMemberships.createdAt))
        .limit(200)
    : [];
  const pos = new Map<number, string[]>();
  const neg = new Map<number, string[]>();
  for (const r of rows) {
    const m = r.rejected ? neg : pos;
    m.set(r.boxId, [...(m.get(r.boxId) ?? []), `${r.from}: ${r.subject}`]);
  }
  return { pos, neg };
}

async function promptBoxDefs(): Promise<(PromptBoxDef & { accountIds: number[] })[]> {
  const boxes = await db.select().from(mailBoxes).where(and(eq(mailBoxes.kind, "prompt"), eq(mailBoxes.enabled, true)));
  const ex = await examplesFor(boxes.map((b) => b.id));
  return boxes.map((b) => ({ id: b.id, name: b.name, prompt: b.prompt ?? "", accountIds: b.accountIds, positives: ex.pos.get(b.id) ?? [], negatives: ex.neg.get(b.id) ?? [] }));
}

async function runBatches<T>(items: T[], size: number, parallel: number, fn: (chunk: T[]) => Promise<void>) {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(parallel, chunks.length) }, async () => {
      while (next < chunks.length) await fn(chunks[next++]);
    }),
  );
}

function toClassify(m: { id: number; fromName: string | null; fromAddress: string; subject: string; text: string; quotedFrom: number | null; signatureFrom: number | null }): ClassifyMail {
  return { id: m.id, from: m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromAddress, subject: m.subject, body: newText(m.text, m).slice(0, 500) };
}

/** Worker: classify new inbox mail into prompt boxes (excluded accounts are never sent). */
export async function classifyNewMail(limit = 200) {
  const boxes = await promptBoxDefs();
  if (!boxes.length) return 0;
  const rows = await db
    .select({ id: mailMessages.id, accountId: mailMessages.accountId, fromName: mailMessages.fromName, fromAddress: mailMessages.fromAddress, subject: mailMessages.subject, text: mailMessages.text, quotedFrom: mailMessages.quotedFrom, signatureFrom: mailMessages.signatureFrom })
    .from(mailMessages)
    .leftJoin(mailClassified, eq(mailClassified.messageId, mailMessages.id))
    .where(and(sql`${mailClassified.messageId} is null`, eq(mailMessages.folder, "inbox"), eq(mailMessages.fromMe, false), gte(mailMessages.date, new Date(Date.now() - 30 * 86_400_000))))
    .orderBy(desc(mailMessages.date))
    .limit(limit);
  if (!rows.length) return 0;
  // Group by the set of boxes that apply to the account so excluded accounts are never sent.
  const groups = new Map<string, { boxes: PromptBoxDef[]; mails: typeof rows }>();
  for (const r of rows) {
    const applicable = boxes.filter((b) => !b.accountIds.length || b.accountIds.includes(r.accountId));
    const key = applicable.map((b) => b.id).join(",");
    if (!groups.has(key)) groups.set(key, { boxes: applicable, mails: [] });
    groups.get(key)!.mails.push(r);
  }
  let n = 0;
  for (const g of groups.values()) {
    if (g.boxes.length) {
      await runBatches(g.mails, 50, 3, async (chunk) => {
        const results = await classifyBatch(chunk.map(toClassify), g.boxes);
        const hits = results.filter((r) => r.box != null);
        if (hits.length)
          await db
            .insert(mailBoxMemberships)
            .values(hits.map((h) => ({ messageId: h.id, boxId: h.box!, source: "ai" as const, reason: h.reason.slice(0, 200) })))
            .onConflictDoNothing();
        n += chunk.length;
      });
    }
    await db.insert(mailClassified).values(g.mails.map((m) => ({ messageId: m.id }))).onConflictDoNothing();
  }
  return n;
}

/** "Test on last 30 days": classify up to 500 recent mails against one (unsaved) box. */
export async function testPromptBox(input: { name: string; prompt: string; accountIds: number[]; boxId?: number }) {
  const rows = await db
    .select({ id: mailMessages.id, accountId: mailMessages.accountId, fromName: mailMessages.fromName, fromAddress: mailMessages.fromAddress, subject: mailMessages.subject, text: mailMessages.text, quotedFrom: mailMessages.quotedFrom, signatureFrom: mailMessages.signatureFrom, date: mailMessages.date, threadId: mailMessages.threadId })
    .from(mailMessages)
    .where(
      and(
        inArray(mailMessages.folder, ["inbox", "archive"]),
        eq(mailMessages.fromMe, false),
        gte(mailMessages.date, new Date(Date.now() - 30 * 86_400_000)),
        input.accountIds.length ? inArray(mailMessages.accountId, input.accountIds) : sql`true`,
      ),
    )
    .orderBy(desc(mailMessages.date))
    .limit(500);
  const ex = input.boxId ? await examplesFor([input.boxId]) : { pos: new Map(), neg: new Map() };
  const box: PromptBoxDef = { id: input.boxId ?? 1, name: input.name, prompt: input.prompt, positives: ex.pos.get(input.boxId ?? -1) ?? [], negatives: ex.neg.get(input.boxId ?? -1) ?? [] };
  const matches: { id: number; threadId: number | null; subject: string; from: string; reason: string; date: string }[] = [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const started = Date.now();
  await runBatches(rows, 50, 5, async (chunk) => {
    const res = await classifyBatch(chunk.map(toClassify), [box]);
    for (const r of res)
      if (r.box != null) {
        const m = byId.get(r.id);
        if (m) matches.push({ id: m.id, threadId: m.threadId, subject: m.subject, from: m.fromName || m.fromAddress, reason: r.reason, date: m.date.toISOString() });
      }
  });
  return { tested: rows.length, matches: matches.sort((a, b) => b.date.localeCompare(a.date)), ms: Date.now() - started };
}

export async function storedTestResult(boxId: number) {
  const [{ n }] = (await db.execute(sql`
    select count(*)::int as n from mail_box_memberships b join mail_messages m on m.id = b.message_id
    where b.box_id = ${boxId} and not b.rejected and m.date >= now() - interval '30 days'
  `)) as unknown as { n: number }[];
  return n;
}

