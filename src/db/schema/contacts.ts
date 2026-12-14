// Contacts (mail profiles + address books) and their project assignments.
// Contact identity is the mail module's `mail_contacts` / `mail_contact_addresses` (dedupe by
// normalized address, several addresses per contact, merge / split). This file only adds where a
// contact was seen (`contact_sources`) and which projects it belongs to (`contact_projects`).
import { sql } from "drizzle-orm";
import { index, integer, pgTable, primaryKey, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { mailAccounts, mailContacts } from "./mail";
import { actorEnum, projects } from "./projects";

export type ContactSourceKind = "mail" | "addressbook";

/** One row per (account, kind, remote id): a mail correspondent or an address-book entry. */
export const contactSources = pgTable(
  "contact_sources",
  {
    id: serial("id").primaryKey(),
    contactId: integer("contact_id")
      .notNull()
      .references(() => mailContacts.id, { onDelete: "cascade" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ContactSourceKind>().notNull(),
    /** mail: the normalized address · addressbook: the provider's entry id. */
    remoteId: text("remote_id").notNull(),
    address: text("address"),
    name: text("name"),
    company: text("company"),
    phones: text("phones").array().notNull().default(sql`'{}'::text[]`),
    /** mail only: mails received from / sent to this address on this account. */
    receivedCount: integer("received_count").notNull().default(0),
    sentCount: integer("sent_count").notNull().default(0),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("contact_sources_account_kind_remote_uq").on(t.accountId, t.kind, t.remoteId),
    index("contact_sources_contact_idx").on(t.contactId),
  ],
);

/** Contact ↔ project (many to many). Mail from the contact also shows in the project. */
export const contactProjects = pgTable(
  "contact_projects",
  {
    contactId: integer("contact_id")
      .notNull()
      .references(() => mailContacts.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: actorEnum("created_by").notNull().default("user"),
  },
  (t) => [primaryKey({ columns: [t.contactId, t.projectId] }), index("contact_projects_project_idx").on(t.projectId)],
);
