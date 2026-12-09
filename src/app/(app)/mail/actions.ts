"use server";
// Server actions for the Mail pages. They call the same engine as MCP (src/server/mail).
import { refresh } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { mailMessages, type MailFolder, type RuleCondition } from "@/db/schema/mail";
import { isModuleActive } from "@/server/dashboard";
import { archive, makeTaskFromMail, moveMessages, rejectBoxMembership, resolveMessageIds, setFlagged, setSeen } from "@/server/mail/actions";
import { createAccount, removeAccount, updateAccount, IMAP_PRESETS } from "@/server/mail/accounts";
import { createConnector } from "@/server/mail/connectors";
import { MailConnectError, type PasswordCredentials } from "@/server/mail/connectors/types";
import { discardDraft, queueSend, saveDraft, sendWarnings, undoSend, type ComposeRequest } from "@/server/mail/compose";
import { mergeContacts, setPinned, setVip, splitAddress } from "@/server/mail/conversations";
import * as ai from "@/server/mail/ai";
import { applyTestResult, createPromptBox, createSmartBox, deleteBox, previewRules, reorderBoxes, updatePromptBox, updateSmartBox } from "@/server/mail/boxes";
import { updateMailSettings } from "@/server/mail/settings";
import { syncAccount } from "@/server/mail/sync";
import { setSetting } from "@/lib/settings";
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
    if (e instanceof MailConnectError) return { ok: false, error: `${e.message}. ${e.hint}` };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/* ---------- Mail actions ---------- */

export async function setThreadsSeen(threadIds: number[], seen: boolean) {
  return run(async () => setSeen(await resolveMessageIds({ threadIds }), seen));
}

export async function archiveThreads(threadIds: number[]) {
  return run(() => archive({ threadIds }));
}

export async function moveThreads(threadIds: number[], folder: MailFolder) {
  return run(async () => moveMessages(await resolveMessageIds({ threadIds }), folder));
}

export async function flagMessage(messageId: number, flagged: boolean) {
  return run(() => setFlagged([messageId], flagged));
}

export async function makeTask(messageId: number) {
  return run(() => makeTaskFromMail(messageId));
}

export async function notThisBox(messageId: number, boxId: number) {
  return run(() => rejectBoxMembership(messageId, boxId));
}

export async function markConversationRead(conversationId: number) {
  return run(async () => {
    const ids = await db.select({ id: mailMessages.id }).from(mailMessages).where(and(eq(mailMessages.conversationId, conversationId), eq(mailMessages.seen, false)));
    return setSeen(ids.map((i) => i.id), true);
  });
}

/* ---------- Compose ---------- */

export type ComposeInput = Omit<ComposeRequest, "sendAt"> & { sendAt?: string | null };

const toReq = (i: ComposeInput): ComposeRequest => ({ ...i, sendAt: i.sendAt ? new Date(i.sendAt) : null });

export async function checkSend(input: ComposeInput) {
  return run(() => sendWarnings(toReq(input)), { refresh: false });
}

export async function sendMail(input: ComposeInput) {
  return run(async () => {
    const r = await queueSend(toReq(input));
    return { outboxId: r.outboxId, sendAt: r.sendAt.toISOString(), threadId: r.threadId };
  });
}

export async function undoSendMail(outboxId: number) {
  return run(() => undoSend(outboxId));
}

export async function saveDraftMail(input: ComposeInput) {
  return run(() => saveDraft(toReq(input)), { refresh: false });
}

export async function discardDraftMail(draftId: number) {
  return run(() => discardDraft(draftId));
}

/* ---------- ✦ AI ---------- */

export async function aiSummary(threadId: number) {
  return run(() => ai.summarizeThread(threadId), { refresh: false });
}

export async function aiWhereYouStand(conversationId: number) {
  return run(() => ai.whereYouStand(conversationId), { refresh: false });
}

export async function aiDraft(opts: { threadId?: number; conversationId?: number; current?: string; instruction?: string }) {
  return run(() => ai.draftReply(opts), { refresh: false });
}

export async function aiShorter(text: string) {
  return run(() => ai.shorter(text), { refresh: false });
}

export async function aiSuggest(conversationId: number) {
  return run(() => ai.suggestReplies(conversationId), { refresh: false });
}

/* ---------- Chat: contacts ---------- */

export async function mergeContactsAction(targetContactId: number, sourceContactId: number) {
  return run(() => mergeContacts(targetContactId, sourceContactId));
}

export async function splitAddressAction(address: string) {
  return run(() => splitAddress(address));
}

export async function pinConversation(id: number, pinned: boolean) {
  return run(() => setPinned(id, pinned));
}

export async function setContactVip(contactId: number, vip: boolean) {
  return run(() => setVip(contactId, vip));
}

/* ---------- Settings ---------- */

export async function saveMailSettings(patch: unknown) {
  return run(() => updateMailSettings(patch));
}

export async function updateAccountAction(id: number, patch: { label?: string; signature?: string | null; isWork?: boolean; aliases?: string[]; displayName?: string | null }) {
  return run(() => updateAccount(id, patch));
}

export async function removeAccountAction(id: number) {
  return run(() => removeAccount(id));
}

/** "Sync now": also runs while a rate-limit pause is pending, and takes an account out of needs_auth if the pull works. */
export async function syncNow(id: number) {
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
  return run(() => createSmartBox(input));
}

export async function updateSmartBoxAction(id: number, patch: { name?: string; rules?: RuleCondition[]; alsoShow?: boolean; enabled?: boolean }) {
  return run(() => updateSmartBox(id, patch));
}

export async function reorderBoxesAction(ids: number[]) {
  return run(() => reorderBoxes(ids));
}

export async function deleteBoxAction(id: number) {
  return run(() => deleteBox(id));
}

export async function previewRulesAction(rules: RuleCondition[]) {
  return run(() => previewRules(rules), { refresh: false });
}

export async function createPromptBoxAction(input: { name: string; prompt: string; accountIds: number[] }) {
  return run(() => createPromptBox(input));
}

export async function updatePromptBoxAction(id: number, patch: { name?: string; prompt?: string; accountIds?: number[]; enabled?: boolean }) {
  return run(() => updatePromptBox(id, patch));
}

export async function testPromptBoxAction(input: { name: string; prompt: string; accountIds: number[]; boxId?: number }) {
  return run(() => ai.testPromptBox(input), { refresh: false });
}

export async function applyTestResultAction(boxId: number, matches: { id: number; reason: string }[]) {
  return run(() => applyTestResult(boxId, matches));
}

/* ---------- OAuth clients (Google Cloud / Entra app) ---------- */

export async function saveOAuthClient(provider: "google" | "microsoft", input: { clientId: string; clientSecret?: string; tenant?: string }) {
  return run(async () => {
    const id = input.clientId.trim();
    if (!id) throw new Error("Client id is required.");
    await setSetting(`mail.${provider}.clientId`, id);
    // Secrets are encrypted by setSetting (SECRET_SETTING_KEYS); empty = keep the stored one.
    if (input.clientSecret?.trim()) await setSetting(`mail.${provider}.clientSecret`, input.clientSecret.trim());
    if (provider === "microsoft") await setSetting("mail.microsoft.tenant", input.tenant?.trim() || "common");
    return true;
  });
}
