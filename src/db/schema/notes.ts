// Owned by the Notes module (milestone 10, VITA-133/135).
import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** Who wrote a change: the user in the UI, Claude via MCP, or the system (seed, worker). */
export type NoteActor = "user" | "claude_mcp" | "system";

/** Tiptap / ProseMirror JSON document. */
export type NoteDoc = { type: "doc"; content?: unknown[] };

export const notes = pgTable(
  "notes",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull().default(""),
    folder: text("folder"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    pinned: boolean("pinned").notNull().default(false),
    /** The overview "Quick note". Exactly one row has this set. */
    isQuick: boolean("is_quick").notNull().default(false),
    /** Locked notes keep `doc` null and store browser-encrypted content in `cipher`. */
    locked: boolean("locked").notNull().default(false),
    cipher: text("cipher"),
    doc: jsonb("doc").$type<NoteDoc>(),
    /** Plain text of the doc (incl. checklist items and table cells) for search and snippets. */
    plainText: text("plain_text").notNull().default(""),
    /** Block types present in the doc, e.g. checklist, table, diagram, sketch, image. */
    blockTypes: text("block_types").array().notNull().default(sql`'{}'::text[]`),
    search: tsvector("search").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('simple', coalesce(${notes.title}, '')), 'A') || setweight(to_tsvector('simple', coalesce(${notes.plainText}, '')), 'B')`,
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").$type<NoteActor>().notNull().default("user"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updated_by").$type<NoteActor>().notNull().default("user"),
    /** Soft delete: "Recently deleted" for 30 days, then purged by the worker. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("notes_search_idx").using("gin", t.search),
    index("notes_updated_idx").on(t.updatedAt),
    index("notes_tags_idx").using("gin", t.tags),
    uniqueIndex("notes_one_quick_idx").on(t.isQuick).where(sql`${t.isQuick} = true`),
  ],
);

/** Last 30 versions per note. */
export const noteVersions = pgTable(
  "note_versions",
  {
    id: serial("id").primaryKey(),
    noteId: integer("note_id")
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    doc: jsonb("doc").$type<NoteDoc>(),
    cipher: text("cipher"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").$type<NoteActor>().notNull().default("user"),
  },
  (t) => [index("note_versions_note_idx").on(t.noteId, t.createdAt)],
);

/** Files and images pasted into a note. Stored in RustFS under notes/{noteId}/… */
export const noteAttachments = pgTable(
  "note_attachments",
  {
    id: serial("id").primaryKey(),
    noteId: integer("note_id")
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    objectKey: text("object_key").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("note_attachments_note_idx").on(t.noteId)],
);
