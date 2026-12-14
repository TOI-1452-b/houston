"use server";
// Server actions for Mail › Contacts and the project inbox. Same services as the MCP tools.
import { refresh } from "next/cache";
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { isModuleActive } from "@/server/dashboard";
import * as contacts from "@/server/contacts";
import { markInboundRead } from "@/server/projects/inbound";

type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>, doRefresh = true): Promise<Result<T>> {
  try {
    if (!(await isModuleActive("mail"))) throw new Error("Mail is not on your dashboard.");
    const data = await fn();
    if (doRefresh) refresh();
    return { ok: true, data: JSON.parse(JSON.stringify(data ?? null)) as T };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function syncContactsAction() {
  await assertOwnerOrDevBypass();
  return run(() => contacts.syncContacts({ addressBooks: true }));
}

export async function assignContactAction(contactId: number, projectId: number) {
  await assertOwnerOrDevBypass();
  return run(() => contacts.assignContact(contactId, projectId, { actor: "user" }));
}

export async function unassignContactAction(contactId: number, projectId: number) {
  await assertOwnerOrDevBypass();
  return run(() => contacts.unassignContact(contactId, projectId, { actor: "user" }));
}

/** Search for the project inbox's "add contact" field (no refresh). */
export async function searchContactsAction(q: string) {
  await assertOwnerOrDevBypass();
  return run(async () => (await contacts.searchContacts(q, 8)).contacts.map((c) => ({ id: c.id, name: c.name, address: c.primaryAddress, projects: c.projects.map((p) => p.id) })), false);
}

export async function markInboundReadAction(input: { ids?: number[]; projectId?: number; read: boolean }) {
  await assertOwnerOrDevBypass();
  return run(() => markInboundRead(input));
}
