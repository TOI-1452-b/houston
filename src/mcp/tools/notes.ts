// Owned by milestone "10 · Notes" (VITA-135). MCP tools for the Notes module.
// Tools here are only listed while the module is active (see src/mcp/server.ts).
// Rules: locked notes expose only title + "locked"; every write is recorded as "edited by Claude · MCP";
// every response carries a deep link (/notes/{id}).
import { z } from "zod";
import type { ToolDef, ToolResult } from "../types";
import type { NoteDoc } from "@/db/schema/notes";
import {
  addChecklistItems,
  checklistItems,
  diagrams,
  findChecklistItem,
  findNodes,
  insertBlocks,
  setChecklistItem,
  setTable,
  table,
  taskList,
  upsertDiagram,
  type PMNode,
  type SketchStroke,
} from "@/server/notes/doc";
import { sketchSvg } from "@/server/notes/sketch";
import { normalizeDiagram, type DiagramInput } from "@/server/notes/diagram";
import { docToMarkdown, markdownToBlocks, markdownToDoc, splitTitle } from "@/server/notes/markdown";
import {
  addToQuickNote,
  createNote,
  deleteNote,
  getNote,
  getQuickNote,
  listAttachments,
  listNotes,
  updateNote,
  type NoteFull,
  type NoteSummary,
} from "@/server/notes/service";

const ACTOR = "claude_mcp" as const;
const link = (id: number) => `/notes/${id}`;

function summary(n: NoteSummary) {
  // Locked notes: only title and "locked", never content or metadata derived from it.
  if (n.locked) return { id: n.id, title: n.title, locked: true as const, link: link(n.id) };
  return {
    id: n.id,
    title: n.title,
    folder: n.folder,
    tags: n.tags,
    pinned: n.pinned,
    locked: false as const,
    quickNote: n.isQuick,
    blocks: n.blockTypes,
    snippet: n.snippet,
    updatedAt: n.updatedAt,
    updatedBy: n.updatedBy,
    link: link(n.id),
  };
}

async function writable(id: number | undefined, quick?: boolean): Promise<NoteFull | ToolResult> {
  const n = quick || id === undefined ? await getQuickNote() : await getNote(id);
  if (!n) return { error: `Note ${id} not found`, link: "/notes" };
  if (n.locked) return { error: "This note is locked. Its content is encrypted in the browser and can't be read or changed via MCP.", link: link(n.id) };
  return n;
}

/** Keeps per-tool argument types while storing tools in a ToolDef[]. */
const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

const isErr = (x: NoteFull | ToolResult): x is ToolResult => !("doc" in x);

function written(n: NoteFull, extra: Record<string, unknown> = {}): ToolResult {
  return { data: { ...summary(n), ...extra }, link: link(n.id) };
}

const tableInput = z.object({
  header: z.array(z.string()).optional().describe("Header cells. Omit for a table without header row."),
  rows: z.array(z.array(z.string())).describe("Body rows, each an array of cell texts."),
});

const diagramInput = z.union([
  z.string().describe('Text form, e.g. "Request -> Approval -> Data room; Approval -.-> Escalate (48 h)"'),
  z.object({
    nodes: z.array(
      z.object({
        id: z.string(),
        label: z.string().optional(),
        type: z.enum(["box", "rounded", "decision", "note"]).optional(),
        data: z.object({ label: z.string(), sub: z.string().optional() }).optional(),
        position: z.object({ x: z.number(), y: z.number() }).optional(),
      }),
    ),
    edges: z
      .array(z.object({ id: z.string().optional(), source: z.string(), target: z.string(), label: z.string().optional(), dashed: z.boolean().optional() }))
      .optional(),
  }),
]);

export const notesTools: ToolDef[] = [
  tool({
    name: "list_notes",
    description: "List notes, newest first. Filter by folder, tag, pinned or block type (checklist, table, diagram, sketch, image, file). Locked notes show only title and locked.",
    readOnly: true,
    input: {
      folder: z.string().optional(),
      tag: z.string().optional().describe("Tag without #"),
      pinned: z.boolean().optional(),
      type: z.enum(["checklist", "list", "table", "diagram", "sketch", "image", "file", "code", "link"]).optional(),
      recently_deleted: z.boolean().optional().describe("List notes in Recently deleted instead"),
      limit: z.number().int().min(1).max(200).optional(),
    },
    handler: async (a) => {
      const rows = await listNotes({ folder: a.folder, tag: a.tag, pinned: a.pinned, blockType: a.type, deleted: a.recently_deleted, limit: a.limit ?? 50 });
      return { data: rows.map(summary), link: "/notes" };
    },
  }),
  tool({
    name: "search_notes",
    description: "Full-text search over note titles, text, checklist items and table cells. Use #tag in the query to filter by tag.",
    readOnly: true,
    input: { query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() },
    handler: async (a) => {
      const rows = await listNotes({ q: a.query, limit: a.limit ?? 20 });
      return { data: rows.map(summary), link: "/notes" };
    },
  }),
  tool({
    name: "get_note",
    description:
      "Get a note as Markdown (tables as Markdown tables, checklists as - [ ]), plus checklist items with indexes, diagram JSON, sketches (read-only, as SVG images) and attachments. Locked notes return only title and locked. Omit id for the Quick note.",
    readOnly: true,
    input: { id: z.number().int().optional().describe("Note id; omit for the Quick note") },
    handler: async (a) => {
      const n = a.id === undefined ? await getQuickNote() : await getNote(a.id, { includeDeleted: true });
      if (!n) return { error: `Note ${a.id} not found`, link: "/notes" };
      if (n.locked) return { data: { id: n.id, title: n.title, locked: true }, link: link(n.id) };
      const atts = await listAttachments(n.id);
      return {
        data: {
          ...summary(n),
          createdAt: n.createdAt,
          deletedAt: n.deletedAt,
          markdown: docToMarkdown(n.doc, n.title),
          checklist: checklistItems(n.doc),
          diagrams: diagrams(n.doc).map((d, index) => ({ index, ...d })),
          // Sketches are read-only via MCP: returned as an SVG image, never written.
          sketches: findNodes(n.doc, "sketch").map((s, index) => ({
            index,
            strokes: ((s.attrs?.strokes as unknown[]) ?? []).length,
            svg: sketchSvg((s.attrs?.strokes as SketchStroke[]) ?? [], Number(s.attrs?.height ?? 200)),
            note: "Hand-drawn sketch, read-only via MCP (SVG image). Edit it on the Notes page.",
          })),
          attachments: atts.map((x) => ({ id: x.id, name: x.name, mime: x.mime, size: x.sizeBytes, url: `/api/notes/attachments/${x.id}` })),
        },
        link: link(n.id),
      };
    },
  }),
  tool({
    name: "create_note",
    description:
      'Create a note from Markdown (headings, - [ ] checklists, tables, lists, **bold**, ==highlight==, links; ```diagram fences with the text form become diagrams). If title is omitted, a leading "# Title" line is used.',
    input: {
      title: z.string().optional(),
      markdown: z.string().optional(),
      folder: z.string().optional(),
      tags: z.array(z.string()).optional(),
      pinned: z.boolean().optional(),
    },
    handler: async (a) => {
      // An empty call must not create a blank "Untitled" note.
      if (!a.title?.trim() && !a.markdown?.trim()) return { error: "Give a title or Markdown content for the new note.", link: "/notes" };
      let title = a.title;
      let md = a.markdown ?? "";
      if (!title) {
        const s = splitTitle(md);
        title = s.title ?? "Untitled";
        md = s.body;
      }
      const n = await createNote({ title, doc: markdownToDoc(md), folder: a.folder ?? null, tags: a.tags ?? [], pinned: a.pinned }, ACTOR);
      return written(n);
    },
  }),
  tool({
    name: "update_note",
    description:
      "Update a note: title, folder, tags, pinned, and/or replace the whole content with Markdown (keep <!-- sketch:N --> markers from get_note to keep sketches). To add content without replacing, use append_to_note.",
    input: {
      id: z.number().int(),
      title: z.string().optional(),
      markdown: z.string().optional(),
      folder: z.string().nullable().optional(),
      tags: z.array(z.string()).optional(),
      pinned: z.boolean().optional(),
    },
    handler: async (a) => {
      const n = await writable(a.id);
      if (isErr(n)) return n;
      let md = a.markdown;
      let title = a.title;
      if (md !== undefined && !title) {
        const s = splitTitle(md);
        if (s.title) {
          title = s.title;
          md = s.body;
        }
      }
      const out = await updateNote(
        n.id,
        {
          title,
          folder: a.folder,
          tags: a.tags,
          pinned: n.isQuick ? undefined : a.pinned,
          doc: md !== undefined ? markdownToDoc(md, n.doc) : undefined,
        },
        ACTOR,
      );
      return written(out!);
    },
  }),
  tool({
    name: "append_to_note",
    description:
      "Append to a note: Markdown text, checklist items and/or a table, at the end or at the end of the section under a heading. Omit id (or set quick_note) to append to the Quick note.",
    input: {
      id: z.number().int().optional(),
      quick_note: z.boolean().optional(),
      markdown: z.string().optional(),
      checklist: z.array(z.string()).optional().describe("New unchecked checklist items"),
      table: tableInput.optional(),
      under_heading: z.string().optional().describe("Heading text; content goes at the end of that section"),
    },
    handler: async (a) => {
      const n = await writable(a.id, a.quick_note);
      if (isErr(n)) return n;
      const blocks: PMNode[] = [];
      if (a.markdown) blocks.push(...markdownToBlocks(a.markdown));
      if (a.checklist?.length) blocks.push(taskList(a.checklist.map((text) => ({ text }))));
      if (a.table) blocks.push(table(a.table.header ?? null, a.table.rows));
      if (!blocks.length) return { error: "Nothing to append: pass markdown, checklist or table.", link: link(n.id) };
      let doc: NoteDoc;
      let found = true;
      if (!a.under_heading && blocks.length === 1 && blocks[0].type === "taskList") {
        doc = addChecklistItems(n.doc, a.checklist ?? []);
      } else {
        const r = insertBlocks(n.doc, blocks, a.under_heading);
        doc = r.doc;
        found = r.found;
      }
      const out = await updateNote(n.id, { doc }, ACTOR);
      return written(out!, found ? {} : { warning: `Heading "${a.under_heading}" not found; appended at the end.` });
    },
  }),
  tool({
    name: "add_to_quick_note",
    description: 'Add checklist lines to the Quick note on the overview, e.g. "call the notary".',
    input: { items: z.array(z.string().min(1)).min(1) },
    handler: async (a) => {
      const q = await getQuickNote();
      if (q.locked) return { error: "The quick note is locked.", link: link(q.id) };
      const n = await addToQuickNote(a.items, ACTOR);
      return written(n, { checklist: checklistItems(n.doc) });
    },
  }),
  tool({
    name: "toggle_note_checklist_item",
    description: "Check or uncheck a checklist item by 0-based index (see get_note) or by its text. Omit checked to toggle. Omit id for the Quick note.",
    input: {
      id: z.number().int().optional(),
      index: z.number().int().min(0).optional(),
      text: z.string().optional(),
      checked: z.boolean().optional(),
    },
    handler: async (a) => {
      if (a.index === undefined && !a.text) return { error: "Pass index or text.", link: "/notes" };
      const n = await writable(a.id, a.id === undefined);
      if (isErr(n)) return n;
      const item = findChecklistItem(n.doc!, { index: a.index, text: a.text });
      if (!item) return { error: "No matching checklist item.", data: { checklist: checklistItems(n.doc) }, link: link(n.id) };
      const out = await updateNote(n.id, { doc: setChecklistItem(n.doc!, item.index, { checked: a.checked ?? !item.checked }) }, ACTOR);
      return written(out!, { item: checklistItems(out!.doc)[item.index] });
    },
  }),
  tool({
    name: "set_table",
    description:
      "Replace a table (table_index, 0-based in document order) or insert a new one at the end / under a heading. Rows are arrays of cell texts.",
    input: {
      id: z.number().int(),
      header: z.array(z.string()).optional(),
      rows: z.array(z.array(z.string())),
      table_index: z.number().int().min(0).optional().describe("Replace this table; omit to insert a new table"),
      under_heading: z.string().optional(),
    },
    handler: async (a) => {
      const n = await writable(a.id);
      if (isErr(n)) return n;
      const r = setTable(n.doc, { header: a.header ?? null, rows: a.rows, index: a.table_index, underHeading: a.under_heading });
      if (a.table_index !== undefined && !r.replaced) return { error: `Table ${a.table_index} not found.`, link: link(n.id) };
      const out = await updateNote(n.id, { doc: r.doc }, ACTOR);
      return written(out!, { replaced: r.replaced });
    },
  }),
  tool({
    name: "upsert_diagram",
    description:
      'Create or update a diagram block (React Flow) from {nodes, edges} or the text form, auto-laid-out. Text form: statements separated by ";" or new lines; "->" arrow, "-.->" dashed, "-|label|->" labelled; [box], (rounded), {decision}, "note: text"; "Label | subtitle". Example: "Request -> Approval -> Data room; Approval -.-> Escalate (48 h)".',
    input: {
      id: z.number().int(),
      diagram: diagramInput,
      diagram_index: z.number().int().min(0).optional().describe("Replace this diagram (0-based); omit to add a new one"),
      direction: z.enum(["LR", "TB"]).optional().describe("Layout direction, default left to right"),
      under_heading: z.string().optional(),
    },
    handler: async (a) => {
      const n = await writable(a.id);
      if (isErr(n)) return n;
      const d = normalizeDiagram(a.diagram as string | DiagramInput, { layout: true, direction: a.direction });
      if (!d.nodes.length) return { error: "The diagram has no nodes.", link: link(n.id) };
      const r = upsertDiagram(n.doc, d, { index: a.diagram_index, underHeading: a.under_heading });
      if (a.diagram_index !== undefined && !r.replaced) return { error: `Diagram ${a.diagram_index} not found.`, link: link(n.id) };
      const out = await updateNote(n.id, { doc: r.doc }, ACTOR);
      return written(out!, { diagram_index: r.index, replaced: r.replaced, nodes: d.nodes.length, edges: d.edges.length });
    },
  }),
  tool({
    name: "delete_note",
    description: 'Move a note to "Recently deleted" (kept 30 days, can be restored on the Notes page). Requires confirm: true. The Quick note can\'t be deleted.',
    destructive: true,
    input: { id: z.number().int() },
    preview: async (a) => {
      const n = await getNote(a.id);
      if (!n) return { error: `Note ${a.id} not found or already deleted.` };
      return { data: { wouldDelete: { id: n.id, title: n.title, locked: n.locked }, restoreWithin: "30 days" }, link: link(n.id) };
    },
    handler: async (a) => {
      const r = await deleteNote(a.id, ACTOR);
      if (!r) return { error: `Note ${a.id} not found, already deleted, or it is the Quick note.`, link: link(a.id) };
      return { data: { id: r.id, title: r.title, deleted: true, restoreWithin: "30 days" }, link: link(r.id) };
    },
  }),
];
