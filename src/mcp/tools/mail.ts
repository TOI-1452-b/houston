// Owned by milestone "9 · Mail" (VITA-131). MCP tools for the Mail module.
// Tools here are only listed while the module is active (see src/mcp/server.ts).
// Rules: drafts are the default, send needs confirm: true, no credentials / raw HTML /
// remote images in responses, a deep link in every response.
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, mailMessages, type MailAddress, type MailFolder } from "@/db/schema/mail";
import { archive, makeTaskFromMail, moveMessages, resolveMessageIds, setSeen } from "@/server/mail/actions";
import * as ai from "@/server/mail/ai";
import { createPromptBox, findBox, listBoxes, updateSmartBox } from "@/server/mail/boxes";
import { queueSend, saveDraft, sendWarnings } from "@/server/mail/compose";
import { findConversations, getConversation, listConversations } from "@/server/mail/conversations";
import { getThread, listMail, type MailSort } from "@/server/mail/list";
import { replySubject } from "@/server/mail/mime";
import { newText, summaryFinished } from "@/server/mail/quotes";
import { getMailSettings, updateMailSettings } from "@/server/mail/settings";
import { mailStats } from "@/server/mail/stats";
import type { ToolDef } from "../types";
import { settingsHref } from "@/lib/settings-sections";

const ACTOR = "claude_mcp" as const;
const FOLDERS = ["inbox", "sent", "drafts", "archive", "spam", "trash"] as const;
const SORTS = ["newest", "oldest_unanswered", "importance", "sender"] as const;

const address = z.object({ address: z.string().email(), name: z.string().optional() });
const ids = {
  message_ids: z.array(z.number().int()).optional().describe("Mail ids"),
  thread_ids: z.array(z.number().int()).optional().describe("Thread ids (all mails in the thread)"),
};

const threadLink = (threadId: number | null | undefined) => (threadId ? `/mail?thread=${threadId}` : "/mail?box=focus");
const chatLink = (conversationId: number) => `/mail/chat/${conversationId}`;

function fmtAddr(list: MailAddress[] | null | undefined) {
  return (list ?? []).map((a) => (a.name ? `${a.name} <${a.address}>` : a.address));
}

async function accountByAddressOrId(v: string | number | undefined) {
  const accounts = await db.select({ id: mailAccounts.id, address: mailAccounts.address, aliases: mailAccounts.aliases, label: mailAccounts.label }).from(mailAccounts);
  if (v == null) return { accounts, account: null };
  const s = String(v).trim().toLowerCase();
  const account = accounts.find((a) => String(a.id) === s || a.address.toLowerCase() === s || a.aliases.some((x) => x.toLowerCase() === s) || a.label.toLowerCase() === s) ?? null;
  return { accounts, account };
}

type Compose = {
  from?: string;
  to?: { address: string; name?: string }[];
  cc?: { address: string; name?: string }[];
  bcc?: { address: string; name?: string }[];
  subject?: string;
  body: string;
  reply_to_mail_id?: number;
  reply_all?: boolean;
};

/** Resolve from-account, recipients and subject for a new mail or a reply. */
async function prepare(input: Compose) {
  let accountId: number | null = null;
  let to = input.to ?? [];
  let cc = input.cc ?? [];
  let subject = input.subject ?? "";
  let threadId: number | null = null;
  const { accounts, account } = await accountByAddressOrId(input.from);
  if (input.from && !account) throw new Error(`Unknown account "${input.from}". Accounts: ${accounts.map((a) => a.address).join(", ")}`);
  if (input.reply_to_mail_id) {
    const [m] = await db.select().from(mailMessages).where(eq(mailMessages.id, input.reply_to_mail_id));
    if (!m) throw new Error("Mail to reply to not found.");
    threadId = m.threadId;
    accountId = account?.id ?? m.accountId;
    const mine = new Set(accounts.flatMap((a) => [a.address.toLowerCase(), ...a.aliases.map((x) => x.toLowerCase())]));
    if (!to.length) {
      const sender = m.fromMe ? m.to : m.replyTo.length ? m.replyTo : [{ address: m.fromAddress, ...(m.fromName ? { name: m.fromName } : {}) }];
      const all = input.reply_all ? [...sender, ...m.to] : sender;
      to = all.filter((a, i, arr) => !mine.has(a.address.toLowerCase()) && arr.findIndex((b) => b.address.toLowerCase() === a.address.toLowerCase()) === i);
      if (input.reply_all && !cc.length) cc = m.cc.filter((a) => !mine.has(a.address.toLowerCase()) && !to.some((t) => t.address.toLowerCase() === a.address.toLowerCase()));
    }
    if (!subject) subject = replySubject(m.subject);
  } else {
    accountId = account?.id ?? accounts[0]?.id ?? null;
  }
  if (!accountId) throw new Error("No mailbox connected.");
  if (!to.length && !cc.length && !(input.bcc ?? []).length) throw new Error("No recipients.");
  const from = accounts.find((a) => a.id === accountId)!;
  return { accountId, from: from.address, to, cc, bcc: input.bcc ?? [], subject, threadId };
}

const composeShape = {
  from: z.string().optional().describe("Sending account (address, label or id). Replies default to the account the mail came to."),
  to: z.array(address).optional().describe("Recipients. For replies, leave empty to answer the sender."),
  cc: z.array(address).optional(),
  bcc: z.array(address).optional(),
  subject: z.string().optional().describe("Subject. For replies, leave empty to use Re: …"),
  body: z.string().min(1).describe("Plain text body. The account signature is added automatically when sending."),
  reply_to_mail_id: z.number().int().optional().describe("Reply to this mail id (sets In-Reply-To / References and the thread)."),
  reply_all: z.boolean().optional(),
};

/** Keeps each tool's input types for its handler (ToolDef[] alone erases them). */
function tool<S extends z.ZodRawShape>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

export const mailTools: ToolDef[] = [
  tool({
    name: "get_mail_stats",
    description: "Mail overview: unread per smart box and account, how many people are waiting on a reply from me, and the longest waiting one.",
    input: {},
    readOnly: true,
    handler: async () => {
      const s = await mailStats();
      return {
        data: {
          unreadFocus: s.unreadFocus,
          personalFilter: s.personalFilter,
          waitingOnMe: s.waitingOnMe,
          longestWaiting: s.longestWaiting && { ...s.longestWaiting, link: threadLink(s.longestWaiting.threadId) },
          waiting: s.waiting.slice(0, 10).map((w) => ({ name: w.name, subject: w.subject, since: w.since, threadId: w.threadId, link: threadLink(w.threadId) })),
          boxes: s.boxes.map((b) => ({ key: b.key, name: b.name, kind: b.kind, unread: b.count })),
          accounts: s.accounts.map((a) => ({ id: a.id, address: a.address, label: a.label, unread: a.unread, status: a.status })),
          drafts: s.drafts,
        },
        link: s.defaultView === "chat" ? "/mail/chat" : "/mail?box=focus",
      };
    },
  }),
  tool({
    name: "list_mail",
    description:
      "List mail threads (newest message per thread). Box: focus, waiting, newsletters, receipts, everything or a box id/name. Query uses the search syntax: words, from:, to:, has:attachment, before:YYYY-MM-DD, after:, is:unread.",
    input: {
      box: z.string().optional(),
      account: z.string().optional().describe("Account address, label or id"),
      folder: z.enum(FOLDERS).optional(),
      unread: z.boolean().optional(),
      to_me: z.boolean().optional(),
      attachments: z.boolean().optional(),
      vip: z.boolean().optional(),
      sort: z.enum(SORTS).optional(),
      query: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).optional(),
    },
    readOnly: true,
    handler: async (a) => {
      let box = a.box ?? null;
      if (box && !["focus", "waiting", "newsletters", "receipts", "everything"].includes(box)) {
        const f = await findBox(box);
        if (!f.box) return { error: f.candidates?.length ? `Which box? ${f.candidates.map((c) => c.name).join(", ")}` : `No box "${box}".` };
        box = f.box.key ?? String(f.box.id);
      }
      const { account } = await accountByAddressOrId(a.account);
      if (a.account && !account) return { error: `Unknown account "${a.account}".` };
      const r = await listMail({
        box,
        account: account?.id ?? null,
        folder: (a.folder as MailFolder | undefined) ?? null,
        filters: { unread: a.unread, toMe: a.to_me, attachments: a.attachments, vip: a.vip },
        sort: a.sort as MailSort | undefined,
        q: a.query ?? null,
        limit: a.limit ?? 25,
        offset: a.offset ?? 0,
      });
      const qs = new URLSearchParams();
      if (a.query) qs.set("q", a.query);
      else if (box) qs.set("box", box);
      return {
        data: {
          title: r.title,
          total: r.total,
          threads: r.rows.map((m) => ({
            threadId: m.threadId,
            mailId: m.messageId,
            from: m.fromMe ? "me" : m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromAddress,
            subject: m.subject,
            snippet: m.snippet,
            date: m.date,
            unread: m.unread > 0,
            messages: m.count,
            tag: m.tag,
            link: threadLink(m.threadId),
          })),
        },
        link: `/mail?${qs}`,
      };
    },
  }),
  tool({
    name: "get_mail",
    description: "One mail as clean text (quotes and signatures stripped unless full=true), with attachment metadata.",
    input: { mail_id: z.number().int(), full: z.boolean().optional() },
    readOnly: true,
    handler: async ({ mail_id, full }) => {
      const [m] = await db.select().from(mailMessages).where(eq(mailMessages.id, mail_id));
      if (!m) return { error: "Mail not found." };
      return {
        data: {
          id: m.id,
          threadId: m.threadId,
          conversationId: m.conversationId,
          accountId: m.accountId,
          folder: m.folder,
          from: m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromAddress,
          to: fmtAddr(m.to),
          cc: fmtAddr(m.cc),
          date: m.date.toISOString(),
          subject: m.subject,
          text: full ? m.text : newText(m.text, { quotedFrom: m.quotedFrom, signatureFrom: m.signatureFrom }),
          unread: !m.seen,
          flagged: m.flagged,
          attachments: m.attachments.filter((x) => !x.inline).map((x) => ({ filename: x.filename, contentType: x.contentType, size: x.size })),
        },
        link: threadLink(m.threadId),
      };
    },
  }),
  tool({
    name: "get_thread",
    description: "A whole thread as clean text, oldest first, with the cached ✦ summary when there are 3+ messages.",
    input: { thread_id: z.number().int(), summarize: z.boolean().optional().describe("Create the ✦ summary if missing (uses the Anthropic key)") },
    readOnly: true,
    handler: async ({ thread_id, summarize }) => {
      const t = await getThread(thread_id);
      if (!t) return { error: "Thread not found." };
      // A cached summary cut off mid-sentence (older token limit) is not passed on.
      let summary = t.thread.summary && summaryFinished(t.thread.summary) ? t.thread.summary : null;
      if (summarize && t.messages.length >= 3) summary = await ai.summarizeThread(thread_id).catch(() => summary);
      return {
        data: {
          threadId: t.thread.id,
          subject: t.thread.subject,
          account: t.account?.address,
          conversationId: t.thread.conversationId,
          boxes: t.boxes.map((b) => b.name),
          summary,
          messages: t.messages.map((m) => ({
            id: m.id,
            from: m.fromMe ? "me" : m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromAddress,
            to: fmtAddr(m.to),
            cc: fmtAddr(m.cc),
            date: m.date.toISOString(),
            text: newText(m.text, { quotedFrom: m.quotedFrom, signatureFrom: m.signatureFrom }),
            attachments: m.attachments.filter((x) => !x.inline).map((x) => x.filename),
          })),
        },
        link: threadLink(thread_id),
      };
    },
  }),
  tool({
    name: "list_conversations",
    description: "Chat view: one entry per person (or group / mailing list), sorted by last activity. Use query to find a person.",
    input: {
      query: z.string().optional(),
      people_only: z.boolean().optional().describe("Hide newsletters, notifications and no-reply senders (default true)"),
      unread: z.boolean().optional(),
      waiting_on_me: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    readOnly: true,
    handler: async (a) => {
      const rows = await listConversations({ peopleOnly: a.people_only ?? true, unread: a.unread, waiting: a.waiting_on_me, q: a.query, limit: a.limit ?? 30 });
      return {
        data: rows.map((c) => ({ id: c.id, kind: c.kind, title: c.title, last: c.lastText, lastAt: c.lastAt, unread: c.unread, waitingOnMe: c.waitingOnMe, link: chatLink(c.id) })),
        link: "/mail/chat",
      };
    },
  }),
  tool({
    name: "get_conversation",
    description: "Everything with one person (or group) as a chat: new text of each mail, threads, and the ✦ 'where you stand' summary. Pass id or a name / address.",
    input: { id: z.number().int().optional(), person: z.string().optional(), limit: z.number().int().min(1).max(200).optional(), summarize: z.boolean().optional() },
    readOnly: true,
    handler: async (a) => {
      let id = a.id;
      if (!id && a.person) {
        const found = await findConversations(a.person);
        if (!found.length) return { error: `No chat found for "${a.person}".` };
        if (found.length > 1 && !found.some((f) => f.title.toLowerCase() === a.person!.toLowerCase()))
          return { data: { candidates: found.map((f) => ({ id: f.id, title: f.title, link: chatLink(f.id) })) }, error: "Several chats match. Ask which one." };
        id = (found.find((f) => f.title.toLowerCase() === a.person!.toLowerCase()) ?? found[0]).id;
      }
      if (!id) return { error: "Pass id or person." };
      const c = await getConversation(id);
      if (!c) return { error: "Conversation not found." };
      let summary = c.conv.summary && summaryFinished(c.conv.summary) ? c.conv.summary : null;
      if (a.summarize && c.messages.length >= 5) summary = await ai.whereYouStand(id).catch(() => summary);
      const msgs = c.messages.slice(-(a.limit ?? 40));
      return {
        data: {
          id: c.conv.id,
          title: c.conv.title,
          kind: c.conv.kind,
          people: c.contacts.map((p) => ({ name: p.name, addresses: p.addresses, vip: p.vip })),
          whereYouStand: summary,
          waitingOnMeSince: c.waitingSince,
          threads: c.threads.map((t) => ({ id: t.id, subject: t.subject, lastAt: t.lastMessageAt, link: threadLink(t.id) })),
          messages: msgs.map((m) => ({ id: m.id, threadId: m.threadId, fromMe: m.fromMe, from: m.fromName ?? m.fromAddress, date: m.date, text: m.body, attachments: m.attachments.filter((x) => !x.inline).map((x) => x.filename) })),
        },
        link: chatLink(id),
      };
    },
  }),
  tool({
    name: "draft_reply",
    description:
      "Create a DRAFT (never sends). Either give the body yourself, or set write_with_ai to let the mail engine draft it from the thread (optionally with an instruction). The draft appears in the dashboard and in the provider's Drafts folder.",
    input: {
      ...composeShape,
      body: z.string().optional().describe("Draft text. Leave empty with write_with_ai=true."),
      write_with_ai: z.boolean().optional(),
      instruction: z.string().optional().describe("What the reply should say, for write_with_ai"),
    },
    handler: async (a) => {
      let body = a.body ?? "";
      if (!body && a.write_with_ai) {
        const [m] = a.reply_to_mail_id ? await db.select({ threadId: mailMessages.threadId }).from(mailMessages).where(eq(mailMessages.id, a.reply_to_mail_id)) : [];
        if (!m?.threadId) return { error: "write_with_ai needs reply_to_mail_id." };
        body = await ai.draftReply({ threadId: m.threadId, instruction: a.instruction });
      }
      if (!body.trim()) return { error: "Body is empty." };
      const p = await prepare({ ...a, body });
      const r = await saveDraft({ accountId: p.accountId, to: p.to, cc: p.cc, bcc: p.bcc, subject: p.subject, text: body, replyToMessageId: a.reply_to_mail_id ?? null }, ACTOR);
      return {
        data: { draftId: r.draftId, mailId: r.messageId, from: p.from, to: fmtAddr(p.to), cc: fmtAddr(p.cc), subject: p.subject, body, note: "Saved as a draft. Nothing was sent." },
        link: r.threadId ? threadLink(r.threadId) : "/mail?folder=drafts",
      };
    },
  }),
  tool({
    name: "send_mail",
    description:
      "Send a new mail or a reply. Without confirm: true it only returns a preview (from, to, subject, body, warnings) and sends nothing. Only pass confirm: true when the user explicitly asked to send this exact mail. A 10 s undo window applies in the dashboard.",
    input: { ...composeShape, confirm: z.boolean().optional().describe("true = really send. Omit to get a preview.") },
    handler: async (a) => {
      const p = await prepare(a);
      const warnings = await sendWarnings({ accountId: p.accountId, to: p.to, cc: p.cc, bcc: p.bcc });
      const preview = { from: p.from, to: fmtAddr(p.to), cc: fmtAddr(p.cc), bcc: fmtAddr(p.bcc), subject: p.subject, body: a.body, warnings: warnings.map((w) => w.message) };
      if (a.confirm !== true) return { data: { preview, sent: false, note: "Preview only. Show it to the user; call again with confirm: true to send." }, link: threadLink(p.threadId) };
      const r = await queueSend({ accountId: p.accountId, to: p.to, cc: p.cc, bcc: p.bcc, subject: p.subject, text: a.body, replyToMessageId: a.reply_to_mail_id ?? null }, ACTOR);
      return { data: { sent: true, sendsAt: r.sendAt.toISOString(), outboxId: r.outboxId, ...preview }, link: threadLink(r.threadId) };
    },
  }),
  tool({
    name: "archive_mail",
    description: "Archive mails or whole threads (moves them out of the inbox).",
    input: ids,
    handler: async (a) => {
      const n = await archive({ messageIds: a.message_ids, threadIds: a.thread_ids }, ACTOR);
      return { data: { archived: n }, link: "/mail?box=focus" };
    },
  }),
  tool({
    name: "mark_read",
    description: "Mark mails or whole threads read (or unread with read: false).",
    input: { ...ids, read: z.boolean().optional() },
    handler: async (a) => {
      const msgIds = await resolveMessageIds({ messageIds: a.message_ids, threadIds: a.thread_ids });
      const n = await setSeen(msgIds, a.read ?? true, ACTOR);
      return { data: { changed: n }, link: a.thread_ids?.length === 1 ? threadLink(a.thread_ids[0]) : "/mail?box=focus" };
    },
  }),
  tool({
    name: "move_mail",
    description: "Move mails or whole threads to a folder (inbox, archive, spam). Use delete_mail for trash.",
    input: { ...ids, folder: z.enum(["inbox", "archive", "spam"]) },
    handler: async (a) => {
      const msgIds = await resolveMessageIds({ messageIds: a.message_ids, threadIds: a.thread_ids });
      const n = await moveMessages(msgIds, a.folder, ACTOR);
      return { data: { moved: n }, link: `/mail?folder=${a.folder}` };
    },
  }),
  tool({
    name: "delete_mail",
    description: "Move mails or whole threads to the trash.",
    input: ids,
    destructive: true,
    preview: async (a) => {
      const msgIds = await resolveMessageIds({ messageIds: a.message_ids, threadIds: a.thread_ids });
      if (!msgIds.length) return { error: "No matching mails found." };
      const rows = await db
        .select({ id: mailMessages.id, subject: mailMessages.subject, from: mailMessages.fromAddress, folder: mailMessages.folder })
        .from(mailMessages)
        .where(inArray(mailMessages.id, msgIds));
      return { data: { wouldMoveToTrash: rows.length, mails: rows.slice(0, 20) }, link: "/mail?box=focus" };
    },
    handler: async (a) => {
      const msgIds = await resolveMessageIds({ messageIds: a.message_ids, threadIds: a.thread_ids });
      const n = await moveMessages(msgIds, "trash", ACTOR);
      return { data: { deleted: n }, link: "/mail?folder=trash" };
    },
  }),
  tool({
    name: "make_task_from_mail",
    description: "Create a task linked to a mail (the task links back to the thread).",
    input: { mail_id: z.number().int(), title: z.string().optional() },
    handler: async ({ mail_id, title }) => {
      const t = await makeTaskFromMail(mail_id, ACTOR, title);
      const [m] = await db.select({ threadId: mailMessages.threadId }).from(mailMessages).where(eq(mailMessages.id, mail_id));
      return { data: t, link: threadLink(m?.threadId) };
    },
  }),
  tool({
    name: "list_boxes",
    description: "Smart boxes (rules) and prompt boxes ✦ in order, with a readable rule description and mails in the last 30 days.",
    input: {},
    readOnly: true,
    handler: async () => {
      const [boxes, settings] = await Promise.all([listBoxes(), getMailSettings()]);
      return {
        data: {
          promptBoxesEnabled: settings.promptBoxesEnabled,
          boxes: boxes.map((b) => ({ id: b.id, key: b.key, kind: b.kind, name: b.name, enabled: b.enabled, alsoShow: b.alsoShow, description: b.description, rules: b.kind === "smart" ? b.rules : undefined, accountIds: b.kind === "prompt" ? b.accountIds : undefined, last30Days: b.count30 })),
        },
        link: settingsHref("mail.smart"),
      };
    },
  }),
  tool({
    name: "update_smart_box",
    description:
      "Change a smart box (by id, key or name): name, enabled, alsoShow, or replace its rules. Rule: {op: IF|AND|OR, field: recipient|recipient_any|sender|domain|subject|body|header|has_attachment|account|age_days|i_wrote_last|vip, cmp: contains|not_contains|is|is_not|matches|not_matches|is_missing|is_present|older_than|newer_than|is_true|is_false, value?}. 'my addresses' and 'VIP list' are special values.",
    input: {
      box: z.string(),
      name: z.string().optional(),
      enabled: z.boolean().optional(),
      also_show: z.boolean().optional(),
      rules: z
        .array(
          z.object({
            op: z.enum(["IF", "AND", "OR"]),
            field: z.enum(["recipient", "recipient_any", "sender", "domain", "subject", "body", "header", "has_attachment", "account", "age_days", "i_wrote_last", "vip"]),
            cmp: z.enum(["contains", "not_contains", "is", "is_not", "matches", "not_matches", "is_missing", "is_present", "older_than", "newer_than", "is_true", "is_false"]),
            value: z.string().optional(),
          }),
        )
        .optional(),
    },
    handler: async (a) => {
      const f = await findBox(a.box);
      if (!f.box) return { error: f.candidates?.length ? `Which box? ${f.candidates.map((c) => c.name).join(", ")}` : `No box "${a.box}".` };
      if (f.box.kind !== "smart") return { error: "That is a prompt box; change it in Mail settings." };
      await updateSmartBox(f.box.id, { name: a.name, enabled: a.enabled, alsoShow: a.also_show, rules: a.rules });
      const updated = (await listBoxes()).find((b) => b.id === f.box!.id);
      return {
        data: updated && {
          id: updated.id,
          name: updated.name,
          description: updated.description,
          last30Days: updated.count30,
        },
        link: settingsHref("mail.smart"),
      };
    },
  }),
  tool({
    name: "test_prompt_box",
    description: "Try a prompt box description on the last 30 days of mail (max 500) and return the matches with reasons. Saves nothing.",
    input: { name: z.string(), prompt: z.string().describe("The box described in the user's own words"), accounts: z.array(z.string()).optional().describe("Limit to these accounts (address or id); default all") },
    readOnly: true,
    handler: async (a) => {
      const accountIds = await resolveAccounts(a.accounts);
      const r = await ai.testPromptBox({ name: a.name, prompt: a.prompt, accountIds });
      return {
        data: {
          tested: r.tested,
          matches: r.matches.slice(0, 50).map((m) => ({ ...m, link: threadLink(m.threadId) })),
          seconds: Math.round(r.ms / 100) / 10,
        },
        link: settingsHref("mail.ai"),
      };
    },
  }),
  tool({
    name: "create_prompt_box",
    description: "Create a prompt box ✦: Claude sorts new mail into it based on the description. Turns on prompt boxes if they are off.",
    input: { name: z.string(), prompt: z.string(), accounts: z.array(z.string()).optional() },
    handler: async (a) => {
      const accountIds = await resolveAccounts(a.accounts);
      const b = await createPromptBox({ name: a.name, prompt: a.prompt, accountIds });
      const s = await getMailSettings();
      if (!s.promptBoxesEnabled) await updateMailSettings({ promptBoxesEnabled: true });
      return {
        data: {
          id: b.id,
          name: b.name,
          note: "New mail from the last 30 days is classified by the worker within a few minutes.",
        },
        link: settingsHref("mail.ai"),
      };
    },
  }),
  tool({
    name: "get_mail_settings",
    description: "Mail settings: personal filter, prompt boxes switch, default sort and view, chat and sending options. Never includes credentials.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: await getMailSettings(), link: settingsHref("mail") }),
  }),
  tool({
    name: "update_mail_settings",
    description:
      "Change mail settings with a partial object, e.g. {personalFilter: {enabled: false}}, {defaultView: 'chat'}, {chat: {hideQuotes: false}}, {sending: {undoSend: true}}. Returns the full settings.",
    input: { patch: z.record(z.string(), z.unknown()) },
    handler: async ({ patch }) => ({ data: await updateMailSettings(patch), link: settingsHref("mail") }),
  }),
];

async function resolveAccounts(list: string[] | undefined): Promise<number[]> {
  if (!list?.length) return [];
  const accounts = await db.select({ id: mailAccounts.id, address: mailAccounts.address }).from(mailAccounts);
  const out: number[] = [];
  for (const v of list) {
    const a = accounts.find((x) => String(x.id) === v || x.address.toLowerCase() === v.toLowerCase());
    if (!a) throw new Error(`Unknown account "${v}".`);
    out.push(a.id);
  }
  return out;
}

