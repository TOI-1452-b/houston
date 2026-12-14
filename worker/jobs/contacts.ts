// Contacts (mail profiles + address books) and the project inbound channel.
// Runs while the mail module is active (worker/index.ts).
import { cleanupMailInbound, routeMail } from "../../src/server/contacts/route";
import { syncAddressBooks } from "../../src/server/contacts/addressbook-sync";
import { syncMailContacts } from "../../src/server/contacts/sync-mail";
import type { Job } from "../types";

export const contactsJobs: Job[] = [
  {
    // Mail from contacts assigned to a project also shows in the project (a reference, never a move).
    name: "contacts.route-mail",
    everySeconds: 30,
    run: async () => {
      const r = await routeMail();
      if (r.added) console.log(`[contacts] routed ${r.added} mail(s) into projects`);
    },
  },
  {
    name: "contacts.sync-mail",
    everySeconds: 120,
    run: async () => {
      const r = await syncMailContacts({ maxBatches: 20 });
      if (r.contacts) console.log(`[contacts] ${r.scanned} mails, ${r.contacts} correspondents updated`);
    },
  },
  {
    name: "contacts.sync-addressbooks",
    everySeconds: 6 * 3600,
    run: async () => {
      const results = await syncAddressBooks();
      for (const r of results) if (r.status === "error") console.warn(`[contacts] address book of account ${r.accountId}: ${r.error}`);
      const removed = await cleanupMailInbound();
      if (removed) console.log(`[contacts] removed ${removed} project inbound item(s) whose mail is gone`);
    },
  },
];
