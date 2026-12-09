// Notes service layer: the UI (API routes, widget) and MCP tools both call this.
// No "server-only" import so the seed script can use it too.
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { noteAttachments, notes, noteVersions, type NoteActor, type NoteDoc } from "@/db/schema/notes";
import {
  addChecklistItems,
  blockTypes,
  emptyDoc,
  hashtags,
  normalizeTag,
  plainText,
  snippet,
} from "./doc";

export const QUICK_TITLE = "Quick note";
export const MAX_VERSIONS = 30;
/** Edits by the same actor within this window update the latest version instead of adding one. */
const VERSION_WINDOW_MS = 5 * 60 * 1000;
export const DELETED_RETENTION_DAYS = 30;

export type NoteSummary = {
  id: number;
  title: string;
  folder: string | null;
  tags: string[];
  pinned: boolean;
  locked: boolean;
  isQuick: boolean;
  blockTypes: string[];
  snippet: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: NoteActor;
  deletedAt: string | null;
};

export type NoteFull = NoteSummary & { doc: NoteDoc | null; cipher: string | null };

type Row = typeof notes.$inferSelect;

function summary(r: Row): NoteSummary {
  return {
    id: r.id,
    title: r.title || "Untitled",
    folder: r.folder,
    tags: r.tags,
    pinned: r.pinned,
    locked: r.locked,
    isQuick: r.isQuick,
    blockTypes: r.locked ? [] : r.blockTypes,
    snippet: r.locked ? "Locked" : snippet(r.plainText),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy,
    deletedAt: r.deletedAt?.toISOString() ?? null,
  };
}

function full(r: Row): NoteFull {
  return { ...summary(r), doc: r.locked ? null : (r.doc ?? emptyDoc()), cipher: r.locked ? r.cipher : null };
}

const summaryCols = {
  id: notes.id,
  title: notes.title,
  folder: notes.folder,
  tags: notes.tags,
  pinned: notes.pinned,
  locked: notes.locked,
  isQuick: notes.isQuick,
  blockTypes: notes.blockTypes,
  plainText: notes.plainText,
  createdAt: notes.createdAt,
  updatedAt: notes.updatedAt,
  updatedBy: notes.updatedBy,
  deletedAt: notes.deletedAt,
};

/* ---------- queries ---------- */

export type ListFilter = {
  q?: string;
  folder?: string;
  tag?: string;
  /** checklist | table | diagram | sketch | image | file */
  blockType?: string;
  pinned?: boolean;
  deleted?: boolean;
  limit?: number;
  offset?: number;
};

/** Builds a prefix tsquery from free text, e.g. "data ro" -> 'data':* & 'ro':* */
export function toTsQuery(q: string): string | null {
  const words = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  if (!words.length) return null;
  return words.map((w) => `'${w.replace(/'/g, "")}':*`).join(" & ");
}

/** Content types a note can be filtered by (`has:sketch` in search, `?has=sketch` on the page). */
export const CONTENT_TYPES = ["checklist", "table", "diagram", "sketch", "image", "file", "code"] as const;
const TYPE_ALIASES: Record<string, string> = {
  checklists: "checklist",
  todo: "checklist",
  todos: "checklist",
  tables: "table",
  diagrams: "diagram",
  sketches: "sketch",
  drawing: "sketch",
  images: "image",
  img: "image",
  files: "file",
  attachment: "file",
  pdf: "file",
};

/** Maps "sketches" / "Sketch" to the stored block type "sketch"; unknown words stay as they are. */
export function normalizeType(t: string): string {
  const k = t.trim().toLowerCase();
  return TYPE_ALIASES[k] ?? k;
}

/** Splits "#tag" and "has:type" tokens out of a search string. */
export function parseQuery(q: string): { text: string; tags: string[]; types: string[] } {
  const tags: string[] = [];
  const types: string[] = [];
  const text = q
    .replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_, sp, t) => {
      tags.push(t.toLowerCase());
      return sp;
    })
    .replace(/(^|\s)has:([\p{L}]+)/giu, (_, sp, t) => {
      types.push(normalizeType(t));
      return sp;
    })
    .replace(/\s+/g, " ")
    .trim();
  return { text, tags, types };
}

export async function listNotes(f: ListFilter = {}): Promise<NoteSummary[]> {
  const where: SQL[] = [f.deleted ? isNotNull(notes.deletedAt) : isNull(notes.deletedAt)];
  let rank: SQL | null = null;
  if (f.q?.trim()) {
    const { text, tags, types } = parseQuery(f.q);
    for (const t of tags) where.push(sql`${notes.tags} @> ARRAY[${t}]::text[]`);
    for (const t of types) where.push(and(eq(notes.locked, false), sql`${notes.blockTypes} @> ARRAY[${t}]::text[]`)!);
    const tsq = text ? toTsQuery(text) : null;
    if (tsq) {
      const like = `%${text.replace(/[%_\\]/g, "\\$&")}%`;
      where.push(
        or(
          sql`${notes.search} @@ to_tsquery('simple', ${tsq})`,
          sql`${notes.title} ilike ${like}`,
          and(eq(notes.locked, false), sql`${notes.plainText} ilike ${like}`),
        )!,
      );
      rank = sql`ts_rank(${notes.search}, to_tsquery('simple', ${tsq}))`;
    }
  }
  if (f.folder) where.push(eq(notes.folder, f.folder));
  if (f.tag) where.push(sql`${notes.tags} @> ARRAY[${normalizeTag(f.tag)}]::text[]`);
  if (f.blockType) where.push(and(eq(notes.locked, false), sql`${notes.blockTypes} @> ARRAY[${normalizeType(f.blockType)}]::text[]`)!);
  if (f.pinned !== undefined) where.push(eq(notes.pinned, f.pinned));
  const rows = await db
    .select(summaryCols)
    .from(notes)
    .where(and(...where))
    .orderBy(...(rank ? [desc(rank), desc(notes.updatedAt)] : [desc(notes.updatedAt)]))
    .limit(Math.min(f.limit ?? 100, 500))
    .offset(f.offset ?? 0);
  return rows.map((r) => summary(r as Row));
}

export async function getNote(id: number, opts: { includeDeleted?: boolean } = {}): Promise<NoteFull | null> {
  const [r] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.id, id), opts.includeDeleted ? undefined : isNull(notes.deletedAt)));
  return r ? full(r) : null;
}

/** Cheap check for live updates: returns updatedAt (ISO) or null if gone. */
export async function getNoteStamp(id: number): Promise<string | null> {
  const [r] = await db
    .select({ u: notes.updatedAt })
    .from(notes)
    .where(and(eq(notes.id, id), isNull(notes.deletedAt)));
  return r?.u.toISOString() ?? null;
}

export type Facets = {
  all: number;
  deleted: number;
  folders: { name: string; n: number }[];
  tags: { name: string; n: number }[];
  blockTypes: { name: string; n: number }[];
};

export async function facets(): Promise<Facets> {
  const live = isNull(notes.deletedAt);
  const [[all], [deleted], folders, tags, bts] = await Promise.all([
    db.select({ n: count() }).from(notes).where(live),
    db.select({ n: count() }).from(notes).where(isNotNull(notes.deletedAt)),
    db
      .select({ name: notes.folder, n: count() })
      .from(notes)
      .where(and(live, isNotNull(notes.folder)))
      .groupBy(notes.folder)
      .orderBy(asc(notes.folder)),
    db.execute<{ name: string; n: number }>(
      sql`select t as name, count(*)::int as n from ${notes}, unnest(${notes.tags}) t where ${notes.deletedAt} is null group by t order by n desc, t limit 12`,
    ),
    db.execute<{ name: string; n: number }>(
      sql`select t as name, count(*)::int as n from ${notes}, unnest(${notes.blockTypes}) t where ${notes.deletedAt} is null and not ${notes.locked} group by t`,
    ),
  ]);
  return {
    all: all.n,
    deleted: deleted.n,
    folders: folders.map((f) => ({ name: f.name!, n: f.n })),
    tags: [...tags].map((t) => ({ name: t.name, n: Number(t.n) })),
    blockTypes: [...bts].map((t) => ({ name: t.name, n: Number(t.n) })),
  };
}

export async function listFolders(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ f: notes.folder })
    .from(notes)
    .where(and(isNull(notes.deletedAt), isNotNull(notes.folder)))
    .orderBy(asc(notes.folder));
  return rows.map((r) => r.f!);
}

/* ---------- writes ---------- */

function derived(doc: NoteDoc | null, manualTags: string[]) {
  const text = plainText(doc);
  const tags = [...new Set([...manualTags.map(normalizeTag).filter(Boolean), ...hashtags(text)])];
  return { plainText: text, blockTypes: blockTypes(doc), tags };
}

export type NoteInput = {
  title?: string;
  doc?: NoteDoc | null;
  folder?: string | null;
  tags?: string[];
  pinned?: boolean;
  locked?: boolean;
  cipher?: string | null;
};

export async function createNote(input: NoteInput, actor: NoteActor = "user"): Promise<NoteFull> {
  const doc = input.locked ? null : (input.doc ?? emptyDoc());
  const d = derived(doc, input.tags ?? []);
  const [r] = await db
    .insert(notes)
    .values({
      title: input.title?.trim() ?? "",
      folder: input.folder?.trim() || null,
      pinned: !!input.pinned,
      locked: !!input.locked,
      cipher: input.locked ? (input.cipher ?? null) : null,
      doc,
      ...(input.locked ? { plainText: "", blockTypes: [], tags: input.tags?.map(normalizeTag) ?? [] } : d),
      createdBy: actor,
      updatedBy: actor,
    })
    .returning();
  await recordVersion(r, actor, true);
  return full(r);
}

export async function updateNote(id: number, patch: NoteInput, actor: NoteActor = "user"): Promise<NoteFull | null> {
  const [cur] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.id, id), isNull(notes.deletedAt)));
  if (!cur) return null;
  const locked = patch.locked ?? cur.locked;
  const set: Partial<typeof notes.$inferInsert> = { updatedAt: new Date(), updatedBy: actor };
  if (patch.title !== undefined) set.title = patch.title.trim();
  if (patch.folder !== undefined) set.folder = patch.folder?.trim() || null;
  if (patch.pinned !== undefined) set.pinned = patch.pinned;
  if (locked) {
    // Content only ever arrives encrypted; never keep clear text next to a lock.
    set.locked = true;
    if (patch.cipher !== undefined) set.cipher = patch.cipher;
    set.doc = null;
    set.plainText = "";
    set.blockTypes = [];
    if (patch.tags !== undefined) set.tags = patch.tags.map(normalizeTag).filter(Boolean);
  } else {
    set.locked = false;
    set.cipher = null;
    const doc = patch.doc !== undefined ? (patch.doc ?? emptyDoc()) : (cur.doc ?? emptyDoc());
    if (patch.doc !== undefined) set.doc = doc;
    Object.assign(set, derived(doc, patch.tags ?? cur.tags));
  }
  const [r] = await db.update(notes).set(set).where(eq(notes.id, id)).returning();
  // Locking: earlier versions hold the content in clear text, so they go. The lock version is the new history start.
  if (locked && !cur.locked) await db.delete(noteVersions).where(and(eq(noteVersions.noteId, id), isNull(noteVersions.cipher)));
  const contentChanged = patch.doc !== undefined || patch.cipher !== undefined || patch.title !== undefined;
  // Every MCP write lands in the history ("edited by Claude · MCP"), metadata-only changes too.
  if (contentChanged || actor === "claude_mcp") await recordVersion(r, actor, actor !== "user");
  return full(r);
}

async function recordVersion(r: Row, actor: NoteActor, forceNew: boolean) {
  const values = { noteId: r.id, title: r.title, doc: r.locked ? null : r.doc, cipher: r.locked ? r.cipher : null, createdBy: actor };
  const [last] = await db
    .select()
    .from(noteVersions)
    .where(eq(noteVersions.noteId, r.id))
    .orderBy(desc(noteVersions.createdAt), desc(noteVersions.id))
    .limit(1);
  if (!forceNew && last && last.createdBy === actor && Date.now() - last.createdAt.getTime() < VERSION_WINDOW_MS) {
    // Same burst of typing: refresh the snapshot, keep its start time.
    await db.update(noteVersions).set({ title: values.title, doc: values.doc, cipher: values.cipher }).where(eq(noteVersions.id, last.id));
    return;
  }
  await db.insert(noteVersions).values(values);
  const old = await db
    .select({ id: noteVersions.id })
    .from(noteVersions)
    .where(eq(noteVersions.noteId, r.id))
    .orderBy(desc(noteVersions.createdAt), desc(noteVersions.id))
    .offset(MAX_VERSIONS);
  if (old.length)
    await db.delete(noteVersions).where(
      inArray(
        noteVersions.id,
        old.map((o) => o.id),
      ),
    );
}

export type VersionSummary = { id: number; title: string; createdAt: string; createdBy: NoteActor; snippet: string };

export async function listVersions(noteId: number): Promise<VersionSummary[]> {
  const rows = await db
    .select()
    .from(noteVersions)
    .where(eq(noteVersions.noteId, noteId))
    .orderBy(desc(noteVersions.createdAt), desc(noteVersions.id))
    .limit(MAX_VERSIONS);
  return rows.map((v) => ({
    id: v.id,
    title: v.title,
    createdAt: v.createdAt.toISOString(),
    createdBy: v.createdBy,
    snippet: v.cipher ? "Locked" : snippet(plainText(v.doc), 90),
  }));
}

export async function getVersion(noteId: number, versionId: number) {
  const [v] = await db
    .select()
    .from(noteVersions)
    .where(and(eq(noteVersions.noteId, noteId), eq(noteVersions.id, versionId)));
  return v ?? null;
}

export async function restoreVersion(noteId: number, versionId: number, actor: NoteActor = "user") {
  const v = await getVersion(noteId, versionId);
  if (!v) return null;
  return updateNote(
    noteId,
    v.cipher ? { title: v.title, locked: true, cipher: v.cipher } : { title: v.title, locked: false, doc: v.doc ?? emptyDoc() },
    actor,
  );
}

export async function deleteNote(id: number, actor: NoteActor = "user") {
  const [r] = await db
    .update(notes)
    .set({ deletedAt: new Date(), updatedBy: actor, pinned: false })
    .where(and(eq(notes.id, id), isNull(notes.deletedAt), eq(notes.isQuick, false)))
    .returning({ id: notes.id, title: notes.title });
  return r ?? null;
}

/** A note with no title, no text and no blocks (what "New note" creates before you type). */
function emptyWhere() {
  return and(
    eq(notes.isQuick, false),
    eq(notes.locked, false),
    eq(notes.pinned, false),
    sql`btrim(${notes.title}) = ''`,
    sql`btrim(${notes.plainText}) = ''`,
    sql`cardinality(${notes.blockTypes}) = 0`,
    sql`not exists (select 1 from ${noteAttachments} where ${noteAttachments.noteId} = ${notes.id})`,
  )!;
}

/**
 * Removes a note for good if it is still empty (ux-rules 5.1: leaving an empty new note discards it).
 * Not soft-deleted: an empty note in Recently deleted would just be clutter again.
 */
export async function discardIfEmpty(id: number): Promise<boolean> {
  const r = await db
    .delete(notes)
    .where(and(eq(notes.id, id), emptyWhere()))
    .returning({ id: notes.id });
  return r.length > 0;
}

/** Cleans up empty notes left behind (closed tab, crash) that nobody touched for `olderThanMs`. */
export async function purgeEmptyNotes(olderThanMs = 10 * 60_000, now = new Date()): Promise<number> {
  const r = await db
    .delete(notes)
    .where(and(emptyWhere(), lt(notes.updatedAt, new Date(now.getTime() - olderThanMs))))
    .returning({ id: notes.id });
  return r.length;
}

export async function restoreNote(id: number) {
  const [r] = await db
    .update(notes)
    .set({ deletedAt: null, updatedAt: new Date() })
    .where(and(eq(notes.id, id), isNotNull(notes.deletedAt)))
    .returning({ id: notes.id });
  return r ?? null;
}

/** Permanently removes notes deleted more than 30 days ago. Returns attachment keys to remove from storage. */
export async function purgeDeleted(now = new Date()): Promise<string[]> {
  const cutoff = new Date(now.getTime() - DELETED_RETENTION_DAYS * 86400_000);
  const gone = await db
    .select({ id: notes.id })
    .from(notes)
    .where(and(isNotNull(notes.deletedAt), lt(notes.deletedAt, cutoff)));
  if (!gone.length) return [];
  const ids = gone.map((g) => g.id);
  const keys = await db.select({ k: noteAttachments.objectKey }).from(noteAttachments).where(inArray(noteAttachments.noteId, ids));
  await db.delete(notes).where(inArray(notes.id, ids));
  return keys.map((k) => k.k);
}

/* ---------- quick note ---------- */

export async function getQuickNote(): Promise<NoteFull> {
  const [r] = await db.select().from(notes).where(eq(notes.isQuick, true));
  if (r) {
    if (r.deletedAt) {
      const [x] = await db.update(notes).set({ deletedAt: null }).where(eq(notes.id, r.id)).returning();
      return full(x);
    }
    return full(r);
  }
  const doc = emptyDoc();
  const [x] = await db
    .insert(notes)
    .values({ title: QUICK_TITLE, isQuick: true, folder: "Quick", doc, createdBy: "system", updatedBy: "system" })
    .onConflictDoNothing()
    .returning();
  if (x) return full(x);
  const [again] = await db.select().from(notes).where(eq(notes.isQuick, true));
  return full(again);
}

export async function addToQuickNote(items: string[], actor: NoteActor = "user") {
  const q = await getQuickNote();
  if (q.locked) throw new Error("The quick note is locked.");
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (!clean.length) return q;
  return (await updateNote(q.id, { doc: addChecklistItems(q.doc, clean) }, actor))!;
}

/** Pinned note shown in the L widget: newest pinned regular note, else the quick note. */
export async function getWidgetPinned(): Promise<NoteFull> {
  const [r] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.pinned, true), isNull(notes.deletedAt), eq(notes.locked, false), ne(notes.isQuick, true)))
    .orderBy(desc(notes.updatedAt))
    .limit(1);
  return r ? full(r) : getQuickNote();
}

export async function recentNotes(limit = 3): Promise<NoteSummary[]> {
  const rows = await db
    .select(summaryCols)
    .from(notes)
    .where(and(isNull(notes.deletedAt), eq(notes.isQuick, false)))
    .orderBy(desc(notes.updatedAt))
    .limit(limit);
  return rows.map((r) => summary(r as Row));
}

/* ---------- attachments ---------- */

export async function addAttachment(a: { noteId: number; objectKey: string; name: string; mime: string; sizeBytes: number }) {
  const [r] = await db.insert(noteAttachments).values(a).returning();
  return r;
}

export async function getAttachment(id: number) {
  const [r] = await db.select().from(noteAttachments).where(eq(noteAttachments.id, id));
  return r ?? null;
}

export async function listAttachments(noteId: number) {
  return db.select().from(noteAttachments).where(eq(noteAttachments.noteId, noteId)).orderBy(asc(noteAttachments.id));
}
