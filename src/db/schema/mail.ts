// Owned by the Mail module (milestone 9, VITA-126..131).
// One model for all mailboxes: connectors write into these tables, UI and MCP only
// talk to the engine in src/server/mail/.
import { sql, type SQL } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export type MailProvider = "gmail" | "microsoft" | "imap" | "proton_bridge";
/** How the account connects (shown in settings). */
export type MailMethod = "gmail_api" | "graph" | "imap_password" | "proton_bridge";
export type MailAddress = { address: string; name?: string };
export type MailAttachment = {
  idx: number;
  filename: string;
  contentType: string;
  size: number;
  /** RustFS key under mail/{accountId}/{messageId}/…; null = not downloaded (too big / not yet). */
  key: string | null;
  inline?: boolean;
};

export const mailAccounts = pgTable("mail_accounts", {
  id: serial("id").primaryKey(),
  provider: text("provider").$type<MailProvider>().notNull(),
  method: text("method").$type<MailMethod>().notNull(),
  label: text("label").notNull(), // "Outlook · work"
  address: text("address").notNull(),
  /** Other addresses that belong to me on this account (send-as, aliases). */
  aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
  displayName: text("display_name"),
  color: text("color").notNull().default("#7FA6D9"),
  /** AES-GCM encrypted JSON (src/lib/crypto.ts). Never returned by MCP. */
  credentials: text("credentials"),
  signature: text("signature"),
  isWork: boolean("is_work").notNull().default(false),
  /** Sample accounts (seed) never contact a provider; sends complete locally. */
  isSample: boolean("is_sample").notNull().default(false),
  status: text("status").$type<"ok" | "syncing" | "error" | "needs_auth" | "paused">().notNull().default("ok"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  /** Connector cursor: Gmail historyId, Graph deltaLinks, IMAP uidValidity/uidNext/modseq per folder. */
  syncState: jsonb("sync_state").$type<Record<string, unknown>>().notNull().default({}),
  position: integer("position").notNull().default(0),
  /** Google / Microsoft sign-in this account borrows its tokens from (VITA-153). Null = own credentials. */
  connectionId: integer("connection_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A person (or list / notification sender). Several addresses can belong to one contact (merge). */
export const mailContacts = pgTable("mail_contacts", {
  id: serial("id").primaryKey(),
  name: text("name"),
  primaryAddress: text("primary_address").notNull(),
  kind: text("kind").$type<"person" | "list" | "noreply">().notNull().default("person"),
  vip: boolean("vip").notNull().default(false),
  avatarColor: text("avatar_color").notNull().default("#3A3A37"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Normalized address → contact. Merge/split moves rows between contacts. */
export const mailContactAddresses = pgTable(
  "mail_contact_addresses",
  {
    address: text("address").primaryKey(),
    contactId: integer("contact_id")
      .notNull()
      .references(() => mailContacts.id, { onDelete: "cascade" }),
  },
  (t) => [index("mail_contact_addresses_contact_idx").on(t.contactId)],
);

/**
 * All threads with the same person (or list / group) across mailboxes. Basis of the chat view.
 * key: `p:<contactId>` person, `l:<list-id>` mailing list, `g:<sorted contact ids>` group.
 */
export const mailConversations = pgTable(
  "mail_conversations",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull().unique(),
    kind: text("kind").$type<"person" | "list" | "group">().notNull(),
    contactId: integer("contact_id").references(() => mailContacts.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    participantIds: integer("participant_ids").array().notNull().default(sql`'{}'::int[]`),
    pinned: boolean("pinned").notNull().default(false),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    summary: text("summary"),
    summaryAt: timestamp("summary_at", { withTimezone: true }),
  },
  (t) => [index("mail_conversations_last_idx").on(t.lastMessageAt)],
);

/** Subject-independent grouping by References / provider thread id. */
export const mailThreads = pgTable(
  "mail_threads",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    providerThreadId: text("provider_thread_id"),
    subject: text("subject").notNull().default(""),
    conversationId: integer("conversation_id").references(() => mailConversations.id, { onDelete: "set null" }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    messageCount: integer("message_count").notNull().default(0),
    summary: text("summary"),
    summaryAt: timestamp("summary_at", { withTimezone: true }),
  },
  (t) => [
    index("mail_threads_account_provider_idx").on(t.accountId, t.providerThreadId),
    index("mail_threads_conversation_idx").on(t.conversationId),
  ],
);

export type MailFolder = "inbox" | "sent" | "drafts" | "archive" | "spam" | "trash" | "other";

export const mailMessages = pgTable(
  "mail_messages",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    /** Provider id: Gmail message id, Graph id, IMAP `${path}:${uidValidity}:${uid}`, `local:<outboxId>`. */
    remoteId: text("remote_id").notNull(),
    folder: text("folder").$type<MailFolder>().notNull().default("inbox"),
    /** Raw provider folder path / Gmail labels. */
    labels: text("labels").array().notNull().default(sql`'{}'::text[]`),
    messageIdHeader: text("message_id_header"),
    inReplyTo: text("in_reply_to"),
    references: text("references").array().notNull().default(sql`'{}'::text[]`),
    threadId: integer("thread_id").references(() => mailThreads.id, { onDelete: "set null" }),
    conversationId: integer("conversation_id").references(() => mailConversations.id, { onDelete: "set null" }),
    fromAddress: text("from_address").notNull().default(""),
    fromName: text("from_name"),
    fromContactId: integer("from_contact_id").references(() => mailContacts.id, { onDelete: "set null" }),
    to: jsonb("to").$type<MailAddress[]>().notNull().default([]),
    cc: jsonb("cc").$type<MailAddress[]>().notNull().default([]),
    bcc: jsonb("bcc").$type<MailAddress[]>().notNull().default([]),
    replyTo: jsonb("reply_to").$type<MailAddress[]>().notNull().default([]),
    date: timestamp("date", { withTimezone: true }).notNull(),
    subject: text("subject").notNull().default(""),
    text: text("text").notNull().default(""),
    /** Sanitized on ingest: no scripts; remote images rewritten to data-remote-src. */
    html: text("html"),
    snippet: text("snippet").notNull().default(""),
    /** Offsets into `text` where quoted text / the signature start (chat view hides them). */
    quotedFrom: integer("quoted_from"),
    signatureFrom: integer("signature_from"),
    hasRemoteImages: boolean("has_remote_images").notNull().default(false),
    seen: boolean("seen").notNull().default(false),
    flagged: boolean("flagged").notNull().default(false),
    answered: boolean("answered").notNull().default(false),
    /** Sent by one of my addresses. */
    fromMe: boolean("from_me").notNull().default(false),
    /** To (not only Cc) contains one of my addresses. */
    toMe: boolean("to_me").notNull().default(false),
    ccMe: boolean("cc_me").notNull().default(false),
    listId: text("list_id"),
    listUnsubscribe: text("list_unsubscribe"),
    isNoreply: boolean("is_noreply").notNull().default(false),
    /** Extra headers rules may look at (lowercased names). */
    headers: jsonb("headers").$type<Record<string, string>>().notNull().default({}),
    hasAttachments: boolean("has_attachments").notNull().default(false),
    attachments: jsonb("attachments").$type<MailAttachment[]>().notNull().default([]),
    /** Sent via MCP: shown as "sent by Claude · MCP" in activity, never in the mail itself. */
    sentBy: text("sent_by").$type<"user" | "claude_mcp">(),
    /** Local copy still waiting in the outbox. */
    pending: boolean("pending").notNull().default(false),
    search: tsvector("search").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('simple', coalesce(${mailMessages.subject}, '') || ' ' || coalesce(${mailMessages.fromName}, '') || ' ' || coalesce(${mailMessages.fromAddress}, '')), 'A') || to_tsvector('english', coalesce(${mailMessages.text}, '')) || to_tsvector('german', coalesce(${mailMessages.text}, ''))`,
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("mail_messages_account_remote_idx").on(t.accountId, t.remoteId),
    index("mail_messages_folder_date_idx").on(t.folder, t.date),
    index("mail_messages_account_folder_idx").on(t.accountId, t.folder, t.date),
    index("mail_messages_thread_idx").on(t.threadId, t.date),
    index("mail_messages_conversation_idx").on(t.conversationId, t.date),
    index("mail_messages_msgid_idx").on(t.messageIdHeader),
    index("mail_messages_from_idx").on(t.fromAddress),
    index("mail_messages_search_idx").using("gin", t.search),
  ],
);

/** A smart box (rules) or prompt box (Claude). Order = position. */
export type RuleCondition = {
  op: "IF" | "AND" | "OR";
  field:
    | "recipient"
    | "recipient_any"
    | "sender"
    | "domain"
    | "subject"
    | "body"
    | "header"
    | "has_attachment"
    | "account"
    | "age_days"
    | "i_wrote_last"
    | "vip";
  cmp:
    | "contains"
    | "not_contains"
    | "is"
    | "is_not"
    | "matches"
    | "not_matches"
    | "is_missing"
    | "is_present"
    | "older_than"
    | "newer_than"
    | "is_true"
    | "is_false";
  value?: string;
};

export const mailBoxes = pgTable("mail_boxes", {
  id: serial("id").primaryKey(),
  kind: text("kind").$type<"smart" | "prompt">().notNull(),
  /** Stable key for defaults: focus | waiting | newsletters | receipts. */
  key: text("key").unique(),
  name: text("name").notNull(),
  icon: text("icon").notNull().default("◎"),
  position: integer("position").notNull().default(0),
  enabled: boolean("enabled").notNull().default(true),
  /** Smart: if true the mail also shows here even when an earlier box matched. */
  alsoShow: boolean("also_show").notNull().default(false),
  rules: jsonb("rules").$type<RuleCondition[]>().notNull().default([]),
  /** Prompt box: description in my own words + which accounts it applies to (empty = all). */
  prompt: text("prompt"),
  accountIds: integer("account_ids").array().notNull().default(sql`'{}'::int[]`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mailBoxMemberships = pgTable(
  "mail_box_memberships",
  {
    messageId: integer("message_id")
      .notNull()
      .references(() => mailMessages.id, { onDelete: "cascade" }),
    boxId: integer("box_id")
      .notNull()
      .references(() => mailBoxes.id, { onDelete: "cascade" }),
    source: text("source").$type<"rule" | "ai" | "user">().notNull(),
    reason: text("reason"),
    /** "Not this box": kept as a negative example for the prompt box, hidden from the box. */
    rejected: boolean("rejected").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.boxId] }), index("mail_box_memberships_box_idx").on(t.boxId)],
);

/** Messages the prompt-box classifier has already looked at (so each mail is sent once). */
export const mailClassified = pgTable("mail_classified", {
  messageId: integer("message_id")
    .primaryKey()
    .references(() => mailMessages.id, { onDelete: "cascade" }),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export type OutboxPayload = {
  to: MailAddress[];
  cc?: MailAddress[];
  bcc?: MailAddress[];
  subject: string;
  html?: string;
  text: string;
  inReplyTo?: string | null;
  references?: string[];
  messageId: string;
  threadId?: number | null;
  attachments?: { filename: string; contentType: string; size: number; key: string }[];
};

/** Drafts, sends and provider writes (flags, moves, deletes). The worker drains it. */
export const mailOutbox = pgTable(
  "mail_outbox",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").$type<"send" | "draft" | "action">().notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<OutboxPayload | null>(),
    /** For kind=action: { op: "flags"|"move"|"delete", remoteIds, seen?, flagged?, folder? } */
    action: jsonb("action").$type<Record<string, unknown> | null>(),
    status: text("status")
      .$type<"pending" | "sending" | "sent" | "failed" | "cancelled">()
      .notNull()
      .default("pending"),
    /** Not before: undo window and "send later". */
    sendAt: timestamp("send_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    /** Local message row shown in the UI while pending. */
    localMessageId: integer("local_message_id"),
    remoteDraftId: text("remote_draft_id"),
    createdBy: text("created_by").$type<"user" | "claude_mcp">().notNull().default("user"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mail_outbox_status_idx").on(t.status, t.sendAt)],
);

/** Mail activity log (e.g. "sent by Claude · MCP"). */
export const mailActivity = pgTable(
  "mail_activity",
  {
    id: serial("id").primaryKey(),
    text: text("text").notNull(),
    actor: text("actor").$type<"user" | "claude_mcp" | "system">().notNull().default("user"),
    messageId: integer("message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mail_activity_created_idx").on(t.createdAt)],
);
