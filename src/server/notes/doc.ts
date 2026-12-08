// Pure helpers for the note document (Tiptap/ProseMirror JSON). No DB, no server-only:
// used by the service layer, MCP tools, seed and tests, and by client components.
import type { NoteDoc } from "@/db/schema/notes";

export type Mark = { type: string; attrs?: Record<string, unknown> };
export type PMNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: Mark[];
};

export type DiagramShape = "box" | "rounded" | "decision" | "note";
export type DiagramNode = {
  id: string;
  type: DiagramShape;
  position: { x: number; y: number };
  data: { label: string; sub?: string; tone?: "default" | "ok" | "accent" | "blue" };
  width?: number;
  height?: number;
};
export type DiagramEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
  dashed?: boolean;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};
export type Diagram = { nodes: DiagramNode[]; edges: DiagramEdge[] };

export type SketchStroke = {
  tool: "pen" | "marker";
  color: string;
  size: number;
  /** [x, y, pressure] in sketch coordinates (width 720). */
  points: [number, number, number][];
};

export const emptyDoc = (): NoteDoc => ({ type: "doc", content: [{ type: "paragraph" }] });

/* ---------- builders ---------- */

export const txt = (text: string, marks?: Mark[]): PMNode => (marks?.length ? { type: "text", text, marks } : { type: "text", text });
export const para = (text = ""): PMNode => (text ? { type: "paragraph", content: [txt(text)] } : { type: "paragraph" });
export const heading = (level: 1 | 2 | 3, text: string): PMNode => ({
  type: "heading",
  attrs: { level },
  content: text ? [txt(text)] : undefined,
});
export const taskItem = (text: string, checked = false): PMNode => ({
  type: "taskItem",
  attrs: { checked },
  content: [para(text)],
});
export const taskList = (items: { text: string; checked?: boolean }[]): PMNode => ({
  type: "taskList",
  content: items.map((i) => taskItem(i.text, !!i.checked)),
});
export const table = (header: string[] | null, rows: string[][]): PMNode => {
  const width = Math.max(header?.length ?? 0, ...rows.map((r) => r.length), 1);
  const cell = (type: "tableHeader" | "tableCell", v: string): PMNode => ({ type, content: [para(v)] });
  const row = (type: "tableHeader" | "tableCell", cells: string[]): PMNode => ({
    type: "tableRow",
    content: Array.from({ length: width }, (_, i) => cell(type, cells[i] ?? "")),
  });
  return {
    type: "table",
    content: [...(header ? [row("tableHeader", header)] : []), ...rows.map((r) => row("tableCell", r))],
  };
};
export const diagramBlock = (d: Diagram, height = 260): PMNode => ({
  type: "diagram",
  attrs: { nodes: d.nodes, edges: d.edges, height },
});
export const sketchBlock = (strokes: SketchStroke[], height = 200): PMNode => ({
  type: "sketch",
  attrs: { strokes, height },
});

/* ---------- reading ---------- */

/** Inline text of a node (marks dropped, item links as their label). */
export function inlineText(n: PMNode): string {
  if (n.type === "text") return n.text ?? "";
  if (n.type === "hardBreak") return "\n";
  if (n.type === "itemLink") return String(n.attrs?.label ?? "");
  if (n.type === "tableCell" || n.type === "tableHeader") return (n.content ?? []).map(inlineText).join(" ");
  if (n.type === "tableRow") return (n.content ?? []).map(inlineText).join(" | ");
  return (n.content ?? []).map(inlineText).join(n.type === "listItem" || n.type === "taskItem" ? " " : "");
}

/** Plain text for search and snippets: one line per block; includes checklist items, table cells, diagram labels. */
export function plainText(doc: NoteDoc | PMNode | null | undefined): string {
  if (!doc) return "";
  const lines: string[] = [];
  const walk = (n: PMNode) => {
    if (n.type === "diagram") {
      const d = n.attrs as Partial<Diagram> | undefined;
      const labels = [...(d?.nodes ?? []).map((x) => [x.data?.label, x.data?.sub].filter(Boolean).join(" ")), ...(d?.edges ?? []).map((e) => e.label ?? "")];
      const s = labels.filter(Boolean).join(" · ");
      if (s) lines.push(s);
      return;
    }
    if (n.type === "fileAttachment") {
      lines.push(String(n.attrs?.name ?? ""));
      return;
    }
    if (n.type === "paragraph" || n.type === "heading" || n.type === "codeBlock" || n.type === "tableRow") {
      const s = inlineText(n).trim();
      if (s) lines.push(s);
      return;
    }
    if (n.type === "taskItem" || n.type === "listItem") {
      // First paragraph is the item text; nested lists walk on.
      const [first, ...rest] = n.content ?? [];
      if (first) {
        const s = inlineText(first).trim();
        if (s) lines.push(s);
      }
      rest.forEach(walk);
      return;
    }
    (n.content ?? []).forEach(walk);
  };
  walk(doc as PMNode);
  return lines.join("\n");
}

export function blockTypes(doc: NoteDoc | null | undefined): string[] {
  const out = new Set<string>();
  const walk = (n: PMNode) => {
    switch (n.type) {
      case "taskList":
        out.add("checklist");
        break;
      case "bulletList":
      case "orderedList":
      case "dashedList":
        out.add("list");
        break;
      case "table":
        out.add("table");
        break;
      case "diagram":
        out.add("diagram");
        break;
      case "sketch":
        out.add("sketch");
        break;
      case "image":
        out.add("image");
        break;
      case "fileAttachment":
        out.add("file");
        break;
      case "codeBlock":
        out.add("code");
        break;
      case "itemLink":
        out.add("link");
        break;
    }
    (n.content ?? []).forEach(walk);
  };
  if (doc) walk(doc as PMNode);
  const order = ["checklist", "list", "table", "diagram", "sketch", "image", "file", "code", "link"];
  return order.filter((t) => out.has(t));
}

const TAG_RE = /(^|[\s(])#([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;
export function hashtags(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(TAG_RE)) out.add(m[2].toLowerCase());
  return [...out];
}

export function normalizeTag(t: string) {
  return t.replace(/^#/, "").trim().toLowerCase();
}

export function snippet(plain: string, max = 120) {
  const s = plain.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/* ---------- checklist ---------- */

export type ChecklistItem = { index: number; text: string; checked: boolean };

/** Every task item in document order (nested ones too). */
export function checklistItems(doc: NoteDoc | null | undefined): ChecklistItem[] {
  const out: ChecklistItem[] = [];
  const walk = (n: PMNode) => {
    if (n.type === "taskItem") {
      out.push({ index: out.length, text: inlineText(n.content?.[0] ?? { type: "paragraph" }).trim(), checked: !!n.attrs?.checked });
    }
    (n.content ?? []).forEach(walk);
  };
  if (doc) walk(doc as PMNode);
  return out;
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

/** Visits task items in order; `fn` may mutate the item. */
function eachTaskItem(doc: PMNode, fn: (item: PMNode, index: number) => void) {
  let i = 0;
  const walk = (n: PMNode) => {
    if (n.type === "taskItem") fn(n, i++);
    (n.content ?? []).forEach(walk);
  };
  walk(doc);
}

/** Finds a checklist item by 0-based index or by (case-insensitive, substring) text. */
export function findChecklistItem(doc: NoteDoc, by: { index?: number; text?: string }): ChecklistItem | null {
  const items = checklistItems(doc);
  if (by.index !== undefined) return items[by.index] ?? null;
  if (by.text) {
    const q = by.text.trim().toLowerCase();
    return items.find((i) => i.text.toLowerCase() === q) ?? items.find((i) => i.text.toLowerCase().includes(q)) ?? null;
  }
  return null;
}

export function setChecklistItem(doc: NoteDoc, index: number, patch: { checked?: boolean; text?: string }): NoteDoc {
  const next = clone(doc) as PMNode;
  eachTaskItem(next, (item, i) => {
    if (i !== index) return;
    if (patch.checked !== undefined) item.attrs = { ...item.attrs, checked: patch.checked };
    if (patch.text !== undefined) {
      const [, ...rest] = item.content ?? [];
      item.content = [para(patch.text), ...rest];
    }
  });
  return next as NoteDoc;
}

export function removeChecklistItem(doc: NoteDoc, index: number): NoteDoc {
  const next = clone(doc) as PMNode;
  const prune = (n: PMNode, counter: { i: number }) => {
    if (!n.content) return;
    n.content = n.content.filter((c) => {
      if (c.type === "taskItem") {
        const mine = counter.i++;
        if (mine === index) return false;
      }
      prune(c, counter);
      return true;
    });
  };
  prune(next, { i: 0 });
  // Drop task lists left empty.
  next.content = (next.content ?? []).filter((c) => c.type !== "taskList" || (c.content?.length ?? 0) > 0);
  if (!next.content.length) next.content = [para()];
  return next as NoteDoc;
}

/** Appends checklist items to the last top-level task list, or adds a new one at the end. */
export function addChecklistItems(doc: NoteDoc | null, texts: string[], checked = false): NoteDoc {
  const next = clone(doc ?? emptyDoc()) as PMNode;
  const content = (next.content ??= []);
  // Remove a trailing empty paragraph so the list stays at the bottom.
  while (content.length && content[content.length - 1].type === "paragraph" && !content[content.length - 1].content?.length) content.pop();
  const items = texts.map((t) => taskItem(t, checked));
  let lastList: PMNode | undefined;
  for (let i = content.length - 1; i >= 0; i--) {
    if (content[i].type === "taskList") {
      lastList = content[i];
      break;
    }
    if (content[i].type !== "paragraph" || content[i].content?.length) break;
  }
  if (lastList) lastList.content = [...(lastList.content ?? []), ...items];
  else content.push({ type: "taskList", content: items });
  return next as NoteDoc;
}

/* ---------- structural edits (MCP) ---------- */

/** Index (in top-level content) right after the section under the given heading text, or -1. */
export function sectionEnd(doc: NoteDoc, headingText: string): number {
  const content = (doc.content ?? []) as PMNode[];
  const q = headingText.trim().toLowerCase();
  const start = content.findIndex((n) => n.type === "heading" && inlineText(n).trim().toLowerCase() === q);
  const startLoose = start >= 0 ? start : content.findIndex((n) => n.type === "heading" && inlineText(n).toLowerCase().includes(q));
  if (startLoose < 0) return -1;
  const level = Number(content[startLoose].attrs?.level ?? 1);
  for (let i = startLoose + 1; i < content.length; i++) {
    const n = content[i];
    if (n.type === "heading" && Number(n.attrs?.level ?? 1) <= level) return i;
  }
  return content.length;
}

export function insertBlocks(doc: NoteDoc | null, blocks: PMNode[], underHeading?: string): { doc: NoteDoc; found: boolean } {
  const next = clone(doc ?? emptyDoc()) as NoteDoc;
  const content = (next.content ??= []) as PMNode[];
  if (underHeading) {
    const at = sectionEnd(next, underHeading);
    if (at >= 0) {
      // Merge checklist items into a task list that ends the section.
      const prev = content[at - 1];
      if (blocks.length === 1 && blocks[0].type === "taskList" && prev?.type === "taskList") {
        prev.content = [...(prev.content ?? []), ...(blocks[0].content ?? [])];
      } else content.splice(at, 0, ...blocks);
      return { doc: next, found: true };
    }
  }
  while (content.length && content[content.length - 1].type === "paragraph" && !content[content.length - 1].content?.length) content.pop();
  content.push(...blocks);
  return { doc: next, found: !underHeading };
}

function findBlocks(doc: NoteDoc, type: string): number[] {
  return ((doc.content ?? []) as PMNode[]).flatMap((n, i) => (n.type === type ? [i] : []));
}

/** Replaces the n-th top-level table (0-based) or appends a new one. */
export function setTable(doc: NoteDoc | null, t: { header: string[] | null; rows: string[][]; index?: number; underHeading?: string }) {
  const base = doc ?? emptyDoc();
  const block = table(t.header, t.rows);
  const at = t.index !== undefined ? findBlocks(base, "table")[t.index] : undefined;
  if (at !== undefined) {
    const next = clone(base);
    (next.content as PMNode[])[at] = block;
    return { doc: next, replaced: true };
  }
  return { doc: insertBlocks(base, [block], t.underHeading).doc, replaced: false };
}

export function upsertDiagram(doc: NoteDoc | null, d: Diagram, opts: { index?: number; underHeading?: string } = {}) {
  const base = doc ?? emptyDoc();
  const idx = findBlocks(base, "diagram");
  const at = opts.index !== undefined ? idx[opts.index] : undefined;
  if (at !== undefined) {
    const next = clone(base);
    const prev = (next.content as PMNode[])[at];
    (next.content as PMNode[])[at] = diagramBlock(d, Number(prev.attrs?.height ?? 260));
    return { doc: next, replaced: true, index: opts.index! };
  }
  const height = Math.max(220, Math.min(560, diagramExtent(d).height + 80));
  return { doc: insertBlocks(base, [diagramBlock(d, height)], opts.underHeading).doc, replaced: false, index: idx.length };
}

export function diagramExtent(d: Diagram) {
  let w = 0;
  let h = 0;
  for (const n of d.nodes) {
    w = Math.max(w, n.position.x + (n.width ?? 160));
    h = Math.max(h, n.position.y + (n.height ?? 56));
  }
  return { width: w, height: h };
}

export function diagrams(doc: NoteDoc | null | undefined): Diagram[] {
  return ((doc?.content ?? []) as PMNode[])
    .filter((n) => n.type === "diagram")
    .map((n) => ({ nodes: (n.attrs?.nodes as DiagramNode[]) ?? [], edges: (n.attrs?.edges as DiagramEdge[]) ?? [] }));
}

/** Every block node of a type (deep). */
export function findNodes(doc: NoteDoc | null | undefined, type: string): PMNode[] {
  const out: PMNode[] = [];
  const walk = (n: PMNode) => {
    if (n.type === type) out.push(n);
    (n.content ?? []).forEach(walk);
  };
  if (doc) walk(doc as PMNode);
  return out;
}

