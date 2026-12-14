// Address-book sync: reads Google / Microsoft contacts of connected mail accounts (only when the
// connection's granted scopes include a contacts scope) and maps them onto mail contacts.
// All addresses of one entry end up on one contact; the address-book name wins.
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { connections } from "@/db/schema/connections";
import { contactSources } from "@/db/schema/contacts";
import { mailAccounts, mailContacts } from "@/db/schema/mail";
import { connectorFor } from "@/server/mail/accounts";
import { GmailConnector } from "@/server/mail/connectors/gmail";
import { GraphConnector } from "@/server/mail/connectors/graph";
import { mergeContacts } from "@/server/mail/conversations";
import { ensureContact } from "@/server/mail/ingest";
import { contactScopes, fetchAddressBook, type AddressBookEntry, type AddressBookProvider } from "./addressbook";
import { patchSyncStatus, type AddressBookStatus } from "./state";

/** Applies one account's entries. Exported for the DB integration test (no provider needed). */
export async function applyAddressBook(accountId: number, entries: AddressBookEntry[], opts: { complete: boolean } = { complete: true }) {
  const keep: string[] = [];
  let applied = 0;
  for (const e of entries) {
    if (!e.emails.length) continue; // contacts are keyed by address
    const ids: number[] = [];
    for (const a of e.emails) ids.push(await ensureContact(a, e.name, "person"));
    const target = ids[0];
    for (const other of [...new Set(ids)]) if (other !== target) await mergeContacts(target, other);
    if (e.name) await db.update(mailContacts).set({ name: e.name }).where(eq(mailContacts.id, target));
    // An address-book entry is a person, even if a no-reply heuristic said otherwise.
    await db.update(mailContacts).set({ kind: "person" }).where(and(eq(mailContacts.id, target), eq(mailContacts.kind, "noreply")));
    await db
      .insert(contactSources)
      .values({ contactId: target, accountId, kind: "addressbook", remoteId: e.remoteId, address: e.emails[0], name: e.name, company: e.company, phones: e.phones })
      .onConflictDoUpdate({
        target: [contactSources.accountId, contactSources.kind, contactSources.remoteId],
        set: { contactId: target, address: e.emails[0], name: e.name, company: e.company, phones: e.phones, updatedAt: new Date() },
      });
    keep.push(e.remoteId);
    applied++;
  }
  // Entries deleted in the provider lose their source row (only after a complete read).
  let removed = 0;
  if (opts.complete) {
    const conds = [eq(contactSources.accountId, accountId), eq(contactSources.kind, "addressbook")];
    if (keep.length) conds.push(notInArray(contactSources.remoteId, keep));
    removed = (await db.delete(contactSources).where(and(...conds)).returning({ id: contactSources.id })).length;
  }
  return { applied, removed };
}

async function tokenFor(accountId: number): Promise<string | null> {
  const c = await connectorFor(accountId);
  if (c instanceof GmailConnector || c instanceof GraphConnector) return c.accessToken();
  return null;
}

/** Syncs the address books of all connected Google / Microsoft mail accounts (or one). */
export async function syncAddressBooks(opts: { accountId?: number; fetchFn?: typeof fetch } = {}) {
  const accounts = await db
    .select({
      id: mailAccounts.id,
      label: mailAccounts.label,
      provider: mailAccounts.provider,
      isSample: mailAccounts.isSample,
      status: mailAccounts.status,
      scopes: connections.scopes,
      connectionProvider: connections.provider,
    })
    .from(mailAccounts)
    .leftJoin(connections, eq(connections.id, mailAccounts.connectionId))
    .where(opts.accountId ? eq(mailAccounts.id, opts.accountId) : sql`true`);
  const results: AddressBookStatus[] = [];
  const at = () => new Date().toISOString();
  for (const a of accounts) {
    const base = { accountId: a.id, label: a.label, provider: a.provider };
    const provider: AddressBookProvider | null = a.provider === "gmail" ? "google" : a.provider === "microsoft" ? "microsoft" : null;
    if (!provider || a.isSample) {
      results.push({ ...base, status: "unsupported", at: at() });
      continue;
    }
    // Only accounts signed in through Settings › Connections know their granted scopes.
    const scopes = a.connectionProvider ? contactScopes(provider, a.scopes ?? []) : { contacts: false, other: false };
    if (!scopes.contacts && !scopes.other) {
      results.push({ ...base, status: "no_scope", at: at() });
      continue;
    }
    if (a.status === "paused" || a.status === "needs_auth") {
      results.push({ ...base, status: "error", error: `Mailbox is ${a.status === "paused" ? "paused" : "waiting for a reconnect"}`, at: at() });
      continue;
    }
    try {
      const token = await tokenFor(a.id);
      if (!token) throw new Error("No access token");
      const entries = await fetchAddressBook(provider, token, scopes, opts.fetchFn);
      const r = await applyAddressBook(a.id, entries);
      results.push({ ...base, status: "ok", entries: r.applied, at: at() });
    } catch (e) {
      results.push({ ...base, status: "error", error: e instanceof Error ? e.message : String(e), at: at() });
    }
  }
  await patchSyncStatus({ lastAddressBookSyncAt: at(), addressBooks: results });
  return results;
}

/** Address-book source rows of contacts (for the detail view). */
export async function addressBookSources(contactIds: number[]) {
  if (!contactIds.length) return [];
  return db.select().from(contactSources).where(and(inArray(contactSources.contactId, contactIds), eq(contactSources.kind, "addressbook")));
}
