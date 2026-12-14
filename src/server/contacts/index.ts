// Contacts module (mail profiles + address books, project assignment). See src/db/schema/contacts.ts.
export * from "./service";
export { participantsOf } from "./participants";
export { routeMail, backfillContactMail, cleanupMailInbound } from "./route";
export { syncMailContacts } from "./sync-mail";
export { syncAddressBooks, applyAddressBook } from "./addressbook-sync";
