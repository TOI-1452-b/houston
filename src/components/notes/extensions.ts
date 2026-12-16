"use client";
// Tiptap extensions for the Notes editor. Node names match src/server/notes/doc.ts.
import { Extension, InputRule, mergeAttributes, Node, wrappingInputRule, type Editor, type Range } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { BulletList, TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extensions";
import Suggestion, { type SuggestionOptions } from "@tiptap/suggestion";
import { ReactNodeViewRenderer, ReactRenderer } from "@tiptap/react";
import { DiagramView } from "./DiagramView";
import { SketchView } from "./SketchView";
import { SuggestionList, type SuggestionItem, type SuggestionListHandle } from "./SuggestionList";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    dashedList: { toggleDashedList: () => ReturnType };
    noteBlocks: {
      insertDiagram: () => ReturnType;
      insertSketch: () => ReturnType;
      insertItemLink: (attrs: { href: string; label: string; kind: string }) => ReturnType;
      moveCheckedToBottom: () => ReturnType;
    };
  }
}

export const HIGHLIGHT_COLORS = [
  // Swatch colours, mixed from token hues so they follow the mode (the marks themselves are styled in notes.css).
  { name: "yellow", label: "Yellow", css: "color-mix(in oklab, var(--color-accent) 55%, transparent)" },
  { name: "coral", label: "Coral", css: "color-mix(in oklab, var(--color-bad) 55%, transparent)" },
  { name: "green", label: "Green", css: "color-mix(in oklab, var(--color-ok) 55%, transparent)" },
  { name: "blue", label: "Blue", css: "color-mix(in oklab, var(--color-blue) 55%, transparent)" },
  { name: "violet", label: "Violet", css: "color-mix(in oklab, var(--color-violet) 55%, transparent)" },
] as const;

/* ---------- lists ---------- */

/** "* " starts a bulleted list; "- " starts a dashed list (Apple Notes style). */
const Bullets = BulletList.extend({
  addInputRules() {
    return [wrappingInputRule({ find: /^\s*([*+])\s$/, type: this.type })];
  },
});

export const DashedList = BulletList.extend({
  name: "dashedList",
  parseHTML() {
    return [{ tag: 'ul[data-type="dashedList"]', priority: 60 }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["ul", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { "data-type": "dashedList" }), 0];
  },
  addCommands() {
    return {
      toggleDashedList:
        () =>
        ({ commands }) =>
          commands.toggleList(this.name, this.options.itemTypeName, this.options.keepMarks),
    };
  },
  addKeyboardShortcuts() {
    return {};
  },
  addInputRules() {
    return [wrappingInputRule({ find: /^\s*(-)\s$/, type: this.type })];
  },
});

/** "- [ ] " / "- [x] ": typed inside a fresh dashed/bulleted list item, turns it into a checklist. */
const ChecklistShortcut = Extension.create({
  name: "checklistShortcut",
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX])?\]\s$/,
        handler: ({ state, range, chain }) => {
          const $from = state.doc.resolve(range.from);
          const list = $from.depth >= 3 ? $from.node($from.depth - 2) : null;
          if (!list || !["dashedList", "bulletList"].includes(list.type.name)) return null;
          const checked = /x/i.test(state.doc.textBetween(range.from, range.to));
          chain().deleteRange(range).toggleTaskList().updateAttributes("taskItem", { checked }).run();
        },
      }),
    ];
  },
});

/* ---------- highlight with named colors (styled in notes.css) ---------- */

const NamedHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: "yellow",
        parseHTML: (el) => el.getAttribute("data-color") ?? "yellow",
        renderHTML: (a) => ({ "data-color": a.color }),
      },
    };
  },
}).configure({ multicolor: true });

/* ---------- inline item link chip (task, project, mail, event, book, note) ---------- */

export const ItemLink = Node.create({
  name: "itemLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      href: { default: "/" },
      label: { default: "" },
      kind: { default: "link" },
    };
  },
  parseHTML() {
    return [
      {
        tag: "a.item-chip",
        getAttrs: (el) => ({ href: el.getAttribute("href"), label: el.textContent, kind: el.getAttribute("data-kind") ?? "link" }),
      },
    ];
  },
  renderHTML({ node }) {
    return ["a", { class: "item-chip", href: node.attrs.href, "data-kind": node.attrs.kind, contenteditable: "false" }, node.attrs.label];
  },
  renderText({ node }) {
    return `@${node.attrs.label}`;
  },
});

/* ---------- file attachment block ---------- */

function fmtSize(n: number | null) {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const FileAttachment = Node.create({
  name: "fileAttachment",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      attachmentId: { default: null },
      name: { default: "file" },
      mime: { default: null },
      size: { default: null },
      href: { default: "" },
    };
  },
  parseHTML() {
    return [
      {
        tag: "div[data-type=fileAttachment]",
        getAttrs: (el) => JSON.parse(el.getAttribute("data-attrs") ?? "{}"),
      },
    ];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    const kind = a.mime === "application/pdf" ? "PDF" : String(a.name).split(".").pop()?.toUpperCase().slice(0, 4) || "FILE";
    return [
      "div",
      { "data-type": "fileAttachment", "data-attrs": JSON.stringify(a), contenteditable: "false" },
      [
        "a",
        { class: "file-chip", href: a.href, target: "_blank", rel: "noopener" },
        ["span", { class: "text-[12px] font-medium text-muted" }, kind],
        ["span", { class: "truncate" }, a.name],
        ["span", { class: "num font-mono text-[12px] text-faint ml-auto" }, fmtSize(a.size)],
      ],
    ];
  },
});

/* ---------- diagram + sketch blocks (React node views) ---------- */

const jsonAttr = (name: string, def: unknown) => ({
  default: def,
  parseHTML: (el: HTMLElement) => {
    try {
      return JSON.parse(el.getAttribute(`data-${name}`) ?? "null") ?? def;
    } catch {
      return def;
    }
  },
  renderHTML: (a: Record<string, unknown>) => ({ [`data-${name}`]: JSON.stringify(a[name]) }),
});

export const DiagramNode = Node.create({
  name: "diagram",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { nodes: jsonAttr("nodes", []), edges: jsonAttr("edges", []), height: { default: 260 } };
  },
  parseHTML() {
    return [{ tag: "div[data-type=diagram]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "diagram" })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(DiagramView, { stopEvent: () => true });
  },
});

export const SketchNode = Node.create({
  name: "sketch",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { strokes: jsonAttr("strokes", []), height: { default: 200 } };
  },
  parseHTML() {
    return [{ tag: "div[data-type=sketch]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "sketch" })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(SketchView, { stopEvent: () => true });
  },
});

/* ---------- commands ---------- */

const BlockCommands = Extension.create({
  name: "noteBlocks",
  addCommands() {
    return {
      insertDiagram:
        () =>
        ({ commands }) =>
          commands.insertContent([
            {
              type: "diagram",
              attrs: {
                height: 260,
                nodes: [
                  { id: "n1", type: "box", position: { x: 40, y: 90 }, data: { label: "Start" } },
                  { id: "n2", type: "rounded", position: { x: 280, y: 90 }, data: { label: "Next step" } },
                ],
                edges: [{ id: "e1", source: "n1", target: "n2", sourceHandle: "r", targetHandle: "l" }],
              },
            },
            { type: "paragraph" },
          ]),
      insertSketch:
        () =>
        ({ commands }) =>
          commands.insertContent([{ type: "sketch", attrs: { strokes: [], height: 220 } }, { type: "paragraph" }]),
      insertItemLink:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent([
            { type: "itemLink", attrs },
            { type: "text", text: " " },
          ]),
      moveCheckedToBottom:
        () =>
        ({ state, tr, dispatch }) => {
          // The checklist around the cursor, else every top-level checklist.
          const { $from } = state.selection;
          const targets: { pos: number; node: PMNode }[] = [];
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === "taskList") {
              targets.push({ pos: $from.before(d), node: $from.node(d) });
              break;
            }
          }
          if (!targets.length)
            state.doc.forEach((node, offset) => {
              if (node.type.name === "taskList") targets.push({ pos: offset, node });
            });
          if (!targets.length) return false;
          if (dispatch) {
            for (const t of targets.reverse()) {
              const items: PMNode[] = [];
              t.node.forEach((c) => items.push(c));
              const sorted = [...items.filter((i) => !i.attrs.checked), ...items.filter((i) => i.attrs.checked)];
              tr.replaceWith(t.pos + 1, t.pos + t.node.nodeSize - 1, sorted);
            }
          }
          return true;
        },
    };
  },
});

/* ---------- collapsible sections under headings ---------- */

const collapseKey = new PluginKey("collapsibleHeadings");

function collapseDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  let hideUntilLevel: number | null = null;
  doc.forEach((node, offset) => {
    if (node.type.name === "heading") {
      const level = Number(node.attrs.level);
      if (hideUntilLevel !== null && level <= hideUntilLevel) hideUntilLevel = null;
      if (hideUntilLevel !== null) {
        decos.push(Decoration.node(offset, offset + node.nodeSize, { class: "collapsed-hidden" }));
        return;
      }
      decos.push(
        Decoration.widget(
          offset + 1,
          (view) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "heading-toggle";
            b.contentEditable = "false";
            b.setAttribute("aria-label", node.attrs.collapsed ? "Expand section" : "Collapse section");
            b.dataset.collapsed = String(!!node.attrs.collapsed);
            b.innerHTML =
              '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
            b.addEventListener("mousedown", (e) => {
              e.preventDefault();
              e.stopPropagation();
              const cur = view.state.doc.nodeAt(offset);
              if (!cur || cur.type.name !== "heading") return;
              view.dispatch(view.state.tr.setNodeMarkup(offset, undefined, { ...cur.attrs, collapsed: !cur.attrs.collapsed }));
            });
            return b;
          },
          { side: -1, key: `toggle-${offset}-${!!node.attrs.collapsed}`, ignoreSelection: true },
        ),
      );
      if (node.attrs.collapsed) hideUntilLevel = level;
      return;
    }
    if (hideUntilLevel !== null) decos.push(Decoration.node(offset, offset + node.nodeSize, { class: "collapsed-hidden" }));
  });
  return DecorationSet.create(doc, decos);
}

const CollapsibleHeadings = Extension.create({
  name: "collapsibleHeadings",
  addGlobalAttributes() {
    return [
      {
        types: ["heading"],
        attributes: {
          collapsed: {
            default: false,
            parseHTML: (el) => el.getAttribute("data-collapsed") === "true",
            renderHTML: (a) => (a.collapsed ? { "data-collapsed": "true" } : {}),
          },
        },
      },
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: collapseKey,
        state: {
          init: (_, s) => collapseDecorations(s.doc),
          apply: (tr, old) => (tr.docChanged ? collapseDecorations(tr.doc) : old),
        },
        props: { decorations: (s) => collapseKey.getState(s) },
      }),
    ];
  },
});

/* ---------- #hashtags ---------- */

const tagKey = new PluginKey("hashtags");
const TAG_RE = /(^|[\s(])(#[\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;

function tagDecorations(doc: PMNode) {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    if (node.marks.some((m) => m.type.name === "code" || m.type.name === "link")) return;
    for (const m of node.text.matchAll(TAG_RE)) {
      const from = pos + m.index! + m[1].length;
      decos.push(Decoration.inline(from, from + m[2].length, { class: "hashtag" }));
    }
  });
  return DecorationSet.create(doc, decos);
}

const Hashtags = Extension.create({
  name: "hashtags",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tagKey,
        state: { init: (_, s) => tagDecorations(s.doc), apply: (tr, old) => (tr.docChanged ? tagDecorations(tr.doc) : old) },
        props: { decorations: (s) => tagKey.getState(s) },
      }),
    ];
  },
});

/* ---------- tables: "| a | b |" + Enter, TSV paste from Excel / Sheets ---------- */

export function buildTable(schema: Schema, rows: string[][], header = true): PMNode {
  const width = Math.max(...rows.map((r) => r.length), 1);
  const { table, tableRow, tableCell, tableHeader, paragraph } = schema.nodes;
  const cell = (type: typeof tableCell, v: string) => type.create(null, paragraph.create(null, v ? schema.text(v) : null));
  return table.create(
    null,
    rows.map((r, i) =>
      tableRow.create(
        null,
        Array.from({ length: width }, (_, j) => cell(header && i === 0 ? tableHeader : tableCell, (r[j] ?? "").trim())),
      ),
    ),
  );
}

export function parseTsv(text: string): string[][] | null {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (lines.length < 1 || !lines.some((l) => l.includes("\t"))) return null;
  const rows = lines.map((l) => l.split("\t"));
  const w = rows[0].length;
  if (w < 2 || rows.some((r) => Math.abs(r.length - w) > 1)) return null;
  return rows;
}

const TableShortcuts = Extension.create({
  name: "tableShortcuts",
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type.name !== "paragraph" || $from.depth !== 1) return false;
        const text = $from.parent.textContent.trim();
        if (!/^\|.*\|$/.test(text) || text.length < 3) return false;
        const cells = text.slice(1, -1).split("|");
        if (cells.length < 1) return false;
        const node = buildTable(state.schema, [cells, cells.map(() => "")]);
        const start = $from.before(1);
        const tr = state.tr.replaceWith(start, $from.after(1), node);
        // Cursor into the first body cell.
        const firstBodyCell = start + 1 + node.child(0).nodeSize + 1 + 1;
        tr.setSelection(TextSelection.near(tr.doc.resolve(firstBodyCell + 1)));
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("tsvPaste"),
        props: {
          handlePaste: (view, event) => {
            const html = event.clipboardData?.getData("text/html") ?? "";
            if (/<table/i.test(html)) return false; // prosemirror-tables handles HTML tables
            const rows = parseTsv(event.clipboardData?.getData("text/plain") ?? "");
            if (!rows) return false;
            const { $from } = view.state.selection;
            for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "table") return false;
            view.dispatch(view.state.tr.replaceSelectionWith(buildTable(view.state.schema, rows)).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});

/* ---------- suggestion menus: "/" blocks, "@" dashboard items ---------- */

function positionMenu(el: HTMLElement, rect: DOMRect | null | undefined) {
  if (!rect) return;
  const h = el.offsetHeight || 280;
  const below = rect.bottom + 6;
  const top = below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below;
  el.style.top = `${top}px`;
  el.style.left = `${Math.min(rect.left, window.innerWidth - 330)}px`;
}

function menuRenderer() {
  return () => {
    let comp: ReactRenderer<SuggestionListHandle> | null = null;
    return {
      onStart: (props: Parameters<NonNullable<ReturnType<NonNullable<SuggestionOptions["render"]>>["onStart"]>>[0]) => {
        comp = new ReactRenderer(SuggestionList, { props, editor: props.editor });
        comp.element.classList.add("notes-menu-host");
        document.body.appendChild(comp.element);
        requestAnimationFrame(() => positionMenu(comp!.element.firstElementChild as HTMLElement, props.clientRect?.()));
      },
      onUpdate: (props: Parameters<NonNullable<ReturnType<NonNullable<SuggestionOptions["render"]>>["onUpdate"]>>[0]) => {
        comp?.updateProps(props);
        requestAnimationFrame(() => comp && positionMenu(comp.element.firstElementChild as HTMLElement, props.clientRect?.()));
      },
      onKeyDown: (props: { event: KeyboardEvent }) => {
        if (props.event.key === "Escape") {
          comp?.element.remove();
          return true;
        }
        return comp?.ref?.onKeyDown(props.event) ?? false;
      },
      onExit: () => {
        comp?.element.remove();
        comp?.destroy();
        comp = null;
      },
    };
  };
}

export type BlockAction = (editor: Editor) => void;

export const SLASH_ITEMS: (SuggestionItem & { run: BlockAction })[] = [
  { id: "title", title: "Title", hint: "Large heading", run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: "heading", title: "Heading", hint: "Section heading, collapsible", run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: "subheading", title: "Subheading", run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: "body", title: "Body", run: (e) => e.chain().focus().setParagraph().run() },
  { id: "checklist", title: "Checklist", hint: "- [ ]", run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: "bullets", title: "Bulleted list", hint: "*", run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "dashed", title: "Dashed list", hint: "-", run: (e) => e.chain().focus().toggleDashedList().run() },
  { id: "numbered", title: "Numbered list", hint: "1.", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "table", title: "Table", hint: "| a | b |", run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "diagram", title: "Diagram", hint: "React Flow", run: (e) => e.chain().focus().insertDiagram().run() },
  { id: "sketch", title: "Sketch", hint: "Pen, marker, eraser", run: (e) => e.chain().focus().insertSketch().run() },
  { id: "image", title: "Image or file", hint: "Upload", run: (e) => e.view.dom.dispatchEvent(new CustomEvent("notes:pick-file", { bubbles: true })) },
  { id: "code", title: "Monostyled", hint: "Code block", run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: "quote", title: "Quote", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: "divider", title: "Divider", run: (e) => e.chain().focus().setHorizontalRule().run() },
  {
    id: "link",
    title: "Link to task, mail or event",
    hint: "@",
    run: (e) => e.chain().focus().insertContent("@").run(),
  },
];

const SlashCommand = Extension.create({
  name: "slashCommand",
  addProseMirrorPlugins() {
    return [
      Suggestion<SuggestionItem & { run: BlockAction }>({
        editor: this.editor,
        pluginKey: new PluginKey("slash"),
        char: "/",
        allowSpaces: false,
        items: ({ query }) => {
          const q = query.toLowerCase();
          const score = (i: (typeof SLASH_ITEMS)[number]) => {
            const t = i.title.toLowerCase();
            if (t.startsWith(q) || i.id.startsWith(q)) return 0;
            if (t.split(/\s+/).some((w) => w.startsWith(q))) return 1;
            return t.includes(q) ? 2 : 3;
          };
          return SLASH_ITEMS.filter((i) => score(i) < 3).sort((a, b) => score(a) - score(b));
        },
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).run();
          props.run(editor);
        },
        render: menuRenderer() as SuggestionOptions["render"],
      }),
    ];
  },
});

type SearchHit = { id: string; title: string; subtitle?: string; href: string; group: string };

export function kindFromGroup(group: string, href: string) {
  const g = group.toLowerCase();
  if (g.includes("task")) return "task";
  if (g.includes("project")) return "project";
  if (g.includes("mail")) return "mail";
  if (g.includes("event") || g.includes("calendar")) return "event";
  if (g.includes("book")) return "book";
  if (g.includes("note")) return "note";
  return href.split("/")[1] || "link";
}

export async function searchItems(q: string): Promise<SearchHit[]> {
  if (q.trim().length < 2) return [];
  try {
    const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    const j = (await r.json()) as { results: SearchHit[] };
    return j.results;
  } catch {
    return [];
  }
}

const ItemMention = Extension.create({
  name: "itemMention",
  addProseMirrorPlugins() {
    return [
      Suggestion<SuggestionItem & { href?: string; kind?: string }>({
        editor: this.editor,
        pluginKey: new PluginKey("itemMention"),
        char: "@",
        allowSpaces: true,
        items: async ({ query }) => {
          if (query.trim().length < 2) return [{ id: "_hint", title: "Type to search tasks, projects, mail, events, books", disabled: true }];
          const hits = await searchItems(query);
          if (!hits.length) return [{ id: "_none", title: "No matches", disabled: true }];
          return hits.slice(0, 12).map((h) => ({
            id: h.id,
            title: h.title,
            hint: h.group,
            href: h.href,
            kind: kindFromGroup(h.group, h.href),
          }));
        },
        command: ({ editor, range, props }) => {
          if (!props.href) return;
          editor
            .chain()
            .focus()
            .deleteRange(range as Range)
            .insertItemLink({ href: props.href, label: props.title, kind: props.kind ?? "link" })
            .run();
        },
        render: menuRenderer() as SuggestionOptions["render"],
      }),
    ];
  },
});

/* ---------- all extensions ---------- */

export function noteExtensions(opts: { placeholder?: string } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      bulletList: false,
      link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } },
      trailingNode: {},
    }),
    Bullets,
    DashedList,
    TaskList,
    TaskItem.configure({ nested: true }),
    ChecklistShortcut,
    NamedHighlight,
    TableKit.configure({ table: { resizable: true, cellMinWidth: 60 } }),
    Image.configure({ allowBase64: false }),
    ItemLink,
    FileAttachment,
    DiagramNode,
    SketchNode,
    BlockCommands,
    CollapsibleHeadings,
    Hashtags,
    TableShortcuts,
    SlashCommand,
    ItemMention,
    Placeholder.configure({ placeholder: opts.placeholder ?? "Write, or type / for a checklist, table or sketch and @ to link a task" }),
  ];
}
