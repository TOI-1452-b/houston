"use server";
// Server actions for the Mail pages. They call the same engine as MCP (src/server/mail).
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { refresh } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { mailMessages, type MailFolder, type RuleCondition } from "@/db/schema/mail";
import { isModuleActive } from "@/server/dashboard";
import { archive, makeTaskFromMail, markThreadsUnread, moveThreadMessages, rejectBoxMembership, resolveMessageIds, setFlagged, setSeen } from "@/server/mail/actions";
import { createAccount, removeAccount, updateAccount, IMAP_PRESETS } from "@/server/mail/accounts";
import { createConnector } from "@/server/mail/connectors";
import { MailConnectError, type PasswordCredentials } from "@/server/mail/connectors/types";
import { discardDraft, queueSend, saveDraft, sendWarnings, undoSend, type ComposeRequest } from "@/server/mail/compose";
import { mergeContacts, setPinned, setVip, splitAddress } from "@/server/mail/conversations";
import * as ai from "@/server/mail/ai";
import { applyTestResult, createPromptBox, createSmartBox, deleteBox, previewRules, reorderBoxes, updatePromptBox, updateSmartBox } from "@/server/mail/boxes";
import { updateMailSettings } from "@/server/mail/settings";
import { syncAccount } from "@/server/mail/sync";
import type { MailProvider } from "@/db/schema/mail";

async function guard() {
  if (!(await isModuleActive("mail"))) throw new Error("Mail is not on your dashboard.");
}

type Result<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>, opts: { refresh?: boolean } = {}): Promise<Result<T>> {
  try {
    await guard();
    const data = await fn();
    if (opts.refresh !== false) refresh();
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ai.AiUnavailable) return { ok: false, error: e.message };
    if (e instanceof MailConnectError) return { ok: false, error: `${e.message.replace(/[.\s]+$/, "")}. ${e.hint}` };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/* ---------- Mail actions ---------- */

export async function setThreadsSeen(threadIds: number[], seen: boolean) {
  // Unread again = only the newest incoming message per thread (MAIL-27); read = all of them.
  await assertOwnerOrDevBypass();
  return run(async () => (seen ? setSeen(await resolveMessageIds({ threadIds }), true) : markThreadsUnread(threadIds)));
}

export async function archiveThreads(threadIds: number[]) {
  await assertOwnerOrDevBypass();
  return run(() => archive({ threadIds }));
}

/** Move threads out of the folder they are shown in (`from`, null = a box, i.e. the inbox). */
export async function moveThreads(threadIds: number[], folder: MailFolder, from: MailFolder | null = null) {
  await assertOwnerOrDevBypass();
  return run(() => moveThreadMessages(threadIds, folder, from));
}

export async function flagMessage(messageId: number, flagged: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => setFlagged([messageId], flagged));
}

export async function makeTask(messageId: number) {
  await assertOwnerOrDevBypass();
  return run(() => makeTaskFromMail(messageId));
}

export async function notThisBox(messageId: number, boxId: number) {
  await assertOwnerOrDevBypass();
  return run(() => rejectBoxMembership(messageId, boxId));
}

export async function markConversationRead(conversationId: number) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const ids = await db.select({ id: mailMessages.id }).from(mailMessages).where(and(eq(mailMessages.conversationId, conversationId), eq(mailMessages.seen, false)));
    return setSeen(ids.map((i) => i.id), true);
  });
}

/* ---------- Compose ---------- */

export type ComposeInput = Omit<ComposeRequest, "sendAt"> & { sendAt?: string | null };

const toReq = (i: ComposeInput): ComposeRequest => ({ ...i, sendAt: i.sendAt ? new Date(i.sendAt) : null });

export async function checkSend(input: ComposeInput) {
  await assertOwnerOrDevBypass();
  return run(() => sendWarnings(toReq(input)), { refresh: false });
}

export async function sendMail(input: ComposeInput) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await queueSend(toReq(input));
    return { outboxId: r.outboxId, sendAt: r.sendAt.toISOString(), threadId: r.threadId };
  });
}

export async function undoSendMail(outboxId: number) {
  await assertOwnerOrDevBypass();
  return run(() => undoSend(outboxId));
}

export async function saveDraftMail(input: ComposeInput) {
  await assertOwnerOrDevBypass();
  return run(() => saveDraft(toReq(input)), { refresh: false });
}

export async function discardDraftMail(draftId: number) {
  await assertOwnerOrDevBypass();
  return run(() => discardDraft(draftId));
}

/* ---------- ✦ AI ---------- */

export async function aiSummary(threadId: number) {
  await assertOwnerOrDevBypass();
  return run(() => ai.summarizeThread(threadId), { refresh: false });
}

export async function aiWhereYouStand(conversationId: number) {
  await assertOwnerOrDevBypass();
  return run(() => ai.whereYouStand(conversationId), { refresh: false });
}

export async function aiDraft(opts: { threadId?: number; conversationId?: number; current?: string; instruction?: string }) {
  await assertOwnerOrDevBypass();
  return run(() => ai.draftReply(opts), { refresh: false });
}

export async function aiShorter(text: string) {
  await assertOwnerOrDevBypass();
  return run(() => ai.shorter(text), { refresh: false });
}

export async function aiSuggest(conversationId: number) {
  await assertOwnerOrDevBypass();
  return run(() => ai.suggestReplies(conversationId), { refresh: false });
}

/* ---------- Chat: contacts ---------- */

export async function mergeContactsAction(targetContactId: number, sourceContactId: number) {
  await assertOwnerOrDevBypass();
  return run(() => mergeContacts(targetContactId, sourceContactId));
}

export async function splitAddressAction(address: string) {
  await assertOwnerOrDevBypass();
  return run(() => splitAddress(address));
}

export async function pinConversation(id: number, pinned: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => setPinned(id, pinned));
}

export async function setContactVip(contactId: number, vip: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => setVip(contactId, vip));
}

/* ---------- Settings ---------- */

export async function saveMailSettings(patch: unknown) {
  await assertOwnerOrDevBypass();
  return run(() => updateMailSettings(patch));
}

export async function updateAccountAction(id: number, patch: { label?: string; signature?: string | null; isWork?: boolean; aliases?: string[]; displayName?: string | null }) {
  await assertOwnerOrDevBypass();
  return run(() => updateAccount(id, patch));
}

export async function removeAccountAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => removeAccount(id));
}

/** "Sync now": also runs while a rate-limit pause is pending, and takes an account out of needs_auth if the pull works. */
export async function syncNow(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => syncAccount(id, { force: true, budgetMs: 15_000 }));
}

export async function connectImapAccount(input: {
  kind: "icloud" | "gmail" | "proton" | "custom";
  address: string;
  user?: string;
  password: string;
  isWork?: boolean;
  custom?: Omit<PasswordCredentials, "kind" | "user" | "pass">;
}) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const preset = input.kind === "custom" ? input.custom : IMAP_PRESETS[input.kind];
    if (!preset) throw new Error("Server settings missing.");
    const creds: PasswordCredentials = { kind: "password", user: (input.user || input.address).trim(), pass: input.kind === "icloud" || input.kind === "gmail" ? input.password.replace(/\s+/g, "") : input.password.trim(), ...preset };
    const provider: MailProvider = input.kind === "gmail" ? "gmail" : input.kind === "proton" ? "proton_bridge" : "imap";
    const method = input.kind === "proton" ? "proton_bridge" : "imap_password";
    const connector = createConnector({ id: 0, provider, method, address: input.address }, creds, async () => {});
    try {
      await connector.verify();
    } finally {
      await connector.close?.().catch(() => {});
    }
    const id = await createAccount({ provider, method, address: input.address, credentials: creds, isWork: input.isWork });
    void syncAccount(id);
    return id;
  });
}

export async function createSmartBoxAction(input: { name: string; rules: RuleCondition[]; alsoShow?: boolean }) {
  await assertOwnerOrDevBypass();
  return run(() => createSmartBox(input));
}

export async function updateSmartBoxAction(id: number, patch: { name?: string; rules?: RuleCondition[]; alsoShow?: boolean; enabled?: boolean }) {
  await assertOwnerOrDevBypass();
  return run(() => updateSmartBox(id, patch));
}

export async function reorderBoxesAction(ids: number[]) {
  await assertOwnerOrDevBypass();
  return run(() => reorderBoxes(ids));
}

export async function deleteBoxAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => deleteBox(id));
}

export async function previewRulesAction(rules: RuleCondition[]) {
  await assertOwnerOrDevBypass();
  return run(() => previewRules(rules), { refresh: false });
}

export async function createPromptBoxAction(input: { name: string; prompt: string; accountIds: number[] }) {
  await assertOwnerOrDevBypass();
  return run(() => createPromptBox(input));
}

export async function updatePromptBoxAction(id: number, patch: { name?: string; prompt?: string; accountIds?: number[]; enabled?: boolean }) {
  await assertOwnerOrDevBypass();
  return run(() => updatePromptBox(id, patch));
}

export async function testPromptBoxAction(input: { name: string; prompt: string; accountIds: number[]; boxId?: number }) {
  await assertOwnerOrDevBypass();
  return run(() => ai.testPromptBox(input), { refresh: false });
}

export async function applyTestResultAction(boxId: number, matches: { id: number; reason: string }[]) {
  await assertOwnerOrDevBypass();
  return run(() => applyTestResult(boxId, matches));
}
