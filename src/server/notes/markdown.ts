// Markdown <-> note document. Used by MCP (create/update/append/get) and export.
// Diagrams travel as ```diagram fences (JSON or the text form), sketches as <!-- sketch:N --> markers.
import { Marked, type Token, type Tokens, type TokenizerExtension } from "marked";
import type { NoteDoc } from "@/db/schema/notes";
import { findNodes, type Diagram, type Mark, type PMNode } from "./doc";
import { normalizeDiagram } from "./diagram";

/* ---------- Markdown -> doc ---------- */

const highlightExt: TokenizerExtension = {
  name: "highlight",
  level: "inline",
  start: (src: string) => src.indexOf("=="),
  tokenizer(src: string) {
    const m = /^==(?=\S)([\s\S]*?\S)==/.exec(src);
    if (!m) return undefined;
    return { type: "highlight", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
  },
};

const md = new Marked({ gfm: true, extensions: [highlightExt] });

const ATTACHMENT_RE = /\/api\/notes\/attachments\/(\d+)/;

const decode = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e as string] ?? _);

function inline(tokens: Token[] | undefined, marks: Mark[] = []): PMNode[] {
  const out: PMNode[] = [];
  const active = [...marks];
  for (const t of tokens ?? []) {
    switch (t.type) {
      case "text":
      case "escape": {
        const tt = t as Tokens.Text;
        if (tt.tokens?.length && t.type === "text") out.push(...inline(tt.tokens, active));
        else if (tt.text) out.push(textNode(decode(tt.text), active));
        break;
      }
      case "strong":
        out.push(...inline((t as Tokens.Strong).tokens, [...active, { type: "bold" }]));
        break;
      case "em":
        out.push(...inline((t as Tokens.Em).tokens, [...active, { type: "italic" }]));
        break;
      case "del":
        out.push(...inline((t as Tokens.Del).tokens, [...active, { type: "strike" }]));
        break;
      case "highlight":
        out.push(...inline((t as Tokens.Generic).tokens, [...active, { type: "highlight", attrs: { color: "yellow" } }]));
        break;
      case "codespan":
        out.push(textNode(decode((t as Tokens.Codespan).text), [...active, { type: "code" }]));
        break;
      case "br":
        out.push({ type: "hardBreak" });
        break;
      case "link": {
        const l = t as Tokens.Link;
        const label = l.text;
        if (label.startsWith("@") && l.href.startsWith("/")) {
          out.push({ type: "itemLink", attrs: { href: l.href, label: label.slice(1), kind: kindOf(l.href) } });
        } else out.push(...inline(l.tokens, [...active, { type: "link", attrs: { href: l.href } }]));
        break;
      }
      case "image": {
        const im = t as Tokens.Image;
        out.push(textNode(im.text || im.href, active));
        break;
      }
      case "html": {
        const h = (t as Tokens.HTML).text.trim().toLowerCase();
        const tag = /^<(\/?)(u|mark)>$/.exec(h);
        if (tag) {
          const type = tag[2] === "u" ? "underline" : "highlight";
          if (tag[1]) {
            const i = active.map((m) => m.type).lastIndexOf(type);
            if (i >= 0) active.splice(i, 1);
          } else active.push(type === "highlight" ? { type, attrs: { color: "yellow" } } : { type });
        } else if (h === "<br>" || h === "<br/>" || h === "<br />") out.push({ type: "hardBreak" });
        break;
      }
      default:
        if ("text" in t && typeof t.text === "string") out.push(textNode(t.text, active));
    }
  }
  return mergeText(out);
}

function textNode(text: string, marks: Mark[]): PMNode {
  return marks.length ? { type: "text", text, marks: marks.map((m) => ({ ...m })) } : { type: "text", text };
}

function sameMarks(a?: Mark[], b?: Mark[]) {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

function mergeText(nodes: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.type === "text" && !n.text) continue;
    if (prev?.type === "text" && n.type === "text" && sameMarks(prev.marks, n.marks)) prev.text += n.text ?? "";
    else out.push(n);
  }
  return out;
}

export function kindOf(href: string) {
  const seg = href.split("/")[1] ?? "";
  return (
    { projects: "task", mail: "mail", calendar: "event", reading: "book", notes: "note", news: "news", reminders: "reminder" }[seg] ??
    "link"
  );
}

const paragraph = (content: PMNode[]): PMNode => (content.length ? { type: "paragraph", content } : { type: "paragraph" });

function listItems(list: Tokens.List, ctx: Ctx): PMNode {
  const isTask = list.items.length > 0 && list.items.every((i) => i.task);
  const items = list.items.map((it) => {
    const content: PMNode[] = [];
    for (const t of it.tokens) {
      if (t.type === "checkbox") continue;
      if (t.type === "text") content.push(paragraph(inline((t as Tokens.Text).tokens ?? [{ type: "text", raw: t.raw, text: (t as Tokens.Text).text } as Token])));
      else content.push(...blocks([t], ctx));
    }
    if (!content.length || content[0].type !== "paragraph") content.unshift({ type: "paragraph" });
    return isTask ? { type: "taskItem", attrs: { checked: !!it.checked }, content } : { type: "listItem", content };
  });
  if (isTask) return { type: "taskList", content: items };
  if (list.ordered) {
    const start = typeof list.start === "number" ? list.start : 1;
    return { type: "orderedList", attrs: { start }, content: items };
  }
  return { type: "bulletList", content: items };
}

type Ctx = { sketches: PMNode[]; diagrams?: number };

function blocks(tokens: Token[], ctx: Ctx): PMNode[] {
  const out: PMNode[] = [];
  for (const t of tokens) {
    switch (t.type) {
      case "space":
        break;
      case "heading": {
        const h = t as Tokens.Heading;
        out.push({ type: "heading", attrs: { level: Math.min(3, h.depth) }, content: inline(h.tokens) });
        break;
      }
      case "paragraph": {
        const p = t as Tokens.Paragraph;
        const toks = p.tokens.filter((x) => !(x.type === "text" && !(x as Tokens.Text).text.trim()));
        if (toks.length && toks.every((x) => x.type === "image")) {
          for (const x of toks) {
            const im = x as Tokens.Image;
            out.push({ type: "image", attrs: { src: im.href, alt: im.text || null, title: im.title ?? null } });
          }
          break;
        }
        if (toks.length === 1 && toks[0].type === "link" && ATTACHMENT_RE.test((toks[0] as Tokens.Link).href)) {
          const l = toks[0] as Tokens.Link;
          out.push({
            type: "fileAttachment",
            attrs: { attachmentId: Number(ATTACHMENT_RE.exec(l.href)![1]), name: l.text, href: l.href, mime: null, size: null },
          });
          break;
        }
        out.push(paragraph(inline(p.tokens)));
        break;
      }
      case "text": {
        const tt = t as Tokens.Text;
        out.push(paragraph(inline(tt.tokens ?? [{ type: "text", raw: tt.raw, text: tt.text } as Token])));
        break;
      }
      case "list":
        out.push(listItems(t as Tokens.List, ctx));
        break;
      case "table": {
        const tb = t as Tokens.Table;
        const cell = (type: string, c: Tokens.TableCell): PMNode => ({ type, content: [paragraph(inline(c.tokens))] });
        out.push({
          type: "table",
          content: [
            { type: "tableRow", content: tb.header.map((c) => cell("tableHeader", c)) },
            ...tb.rows.map((r) => ({ type: "tableRow", content: r.map((c) => cell("tableCell", c)) })),
          ],
        });
        break;
      }
      case "code": {
        const c = t as Tokens.Code;
        if (c.lang?.trim().toLowerCase() === "diagram") {
          out.push(diagramFromFence(c.text));
          break;
        }
        out.push({
          type: "codeBlock",
          attrs: { language: c.lang || null },
          content: c.text ? [{ type: "text", text: c.text }] : undefined,
        });
        break;
      }
      case "blockquote":
        out.push({ type: "blockquote", content: blocks((t as Tokens.Blockquote).tokens, ctx) });
        break;
      case "hr":
        out.push({ type: "horizontalRule" });
        break;
      case "html": {
        const m = /<!--\s*sketch:(\d+)\s*-->/.exec((t as Tokens.HTML).text);
        if (m && ctx.sketches[Number(m[1])]) out.push(ctx.sketches[Number(m[1])]);
        break;
      }
      default:
        if ("text" in t && typeof t.text === "string" && t.text.trim()) out.push(para2(t.text));
    }
  }
  return out;
}

const para2 = (s: string): PMNode => ({ type: "paragraph", content: [{ type: "text", text: s }] });

function diagramFromFence(body: string): PMNode {
  let d: Diagram;
  const s = body.trim();
  try {
    d = s.startsWith("{") ? normalizeDiagram(JSON.parse(s)) : normalizeDiagram(s);
  } catch {
    d = normalizeDiagram(s);
  }
  const h = d.nodes.reduce((m, n) => Math.max(m, n.position.y + (n.height ?? 56)), 0);
  return { type: "diagram", attrs: { nodes: d.nodes, edges: d.edges, height: Math.max(220, Math.min(560, h + 80)) } };
}

/**
 * Converts Markdown to a note doc. `previous` lets `<!-- sketch:N -->` markers keep the
 * sketches of the note being updated (sketches can't be written via Markdown).
 */
export function markdownToDoc(markdown: string, previous?: NoteDoc | null): NoteDoc {
  const ctx: Ctx = { sketches: findNodes(previous, "sketch") };
  const content = blocks(md.lexer(markdown), ctx);
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** Markdown to blocks for appending (no doc wrapper, no trailing empty paragraph). */
export function markdownToBlocks(markdown: string): PMNode[] {
  return ((markdownToDoc(markdown).content ?? []) as PMNode[]).filter((n) => n.type !== "paragraph" || n.content?.length);
}

/** If the Markdown starts with a "# Title" line, returns it and the rest. */
export function splitTitle(markdown: string): { title: string | null; body: string } {
  const m = /^\s*#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(markdown);
  if (!m) return { title: null, body: markdown };
  return { title: m[1].trim(), body: markdown.slice(m[0].length) };
}

/* ---------- doc -> Markdown ---------- */

const MARK_ORDER = ["link", "bold", "italic", "strike", "underline", "highlight", "code"];

function wrapMark(s: string, m: Mark): string {
  switch (m.type) {
    case "bold":
      return `**${s}**`;
    case "italic":
      return `_${s}_`;
    case "strike":
      return `~~${s}~~`;
    case "underline":
      return `<u>${s}</u>`;
    case "highlight":
      return `==${s}==`;
    case "code":
      return "`" + s + "`";
    case "link":
      return `[${s}](${String(m.attrs?.href ?? "")})`;
    default:
      return s;
  }
}

function escapeMd(s: string) {
  return s.replace(/([\\*_`~[\]])/g, "\\$1").replace(/^(\s*)([#>+-]|\d+\.)(\s)/, "$1\\$2$3");
}

function inlineMd(nodes: PMNode[] | undefined, inTable = false): string {
  let out = "";
  for (const n of nodes ?? []) {
    if (n.type === "text") {
      const isCode = n.marks?.some((m) => m.type === "code");
      let s = isCode ? (n.text ?? "") : escapeMd(n.text ?? "");
      if (inTable) s = s.replace(/\|/g, "\\|");
      // Keep whitespace outside the markers so `** x**` doesn't break emphasis.
      const lead = /^\s*/.exec(s)![0];
      const trail = /\s*$/.exec(s)![0];
      let core = s.slice(lead.length, s.length - trail.length);
      if (core) {
        const marks = [...(n.marks ?? [])].sort((a, b) => MARK_ORDER.indexOf(b.type) - MARK_ORDER.indexOf(a.type));
        for (const m of marks) core = wrapMark(core, m);
      }
      out += lead + core + trail;
    } else if (n.type === "hardBreak") out += inTable ? "<br>" : "  \n";
    else if (n.type === "itemLink") out += `[@${String(n.attrs?.label ?? "")}](${String(n.attrs?.href ?? "")})`;
    else out += inlineMd(n.content, inTable);
  }
  return out;
}

function indent(s: string, pad: string) {
  return s
    .split("\n")
    .map((l, i) => (i === 0 || !l ? l : pad + l))
    .join("\n");
}

function listMd(n: PMNode, ctx: { sketch: number; diagram: number }): string {
  const start = Number(n.attrs?.start ?? 1);
  return (n.content ?? [])
    .map((item, i) => {
      const bullet =
        n.type === "orderedList" ? `${start + i}. ` : n.type === "taskList" ? `- [${item.attrs?.checked ? "x" : " "}] ` : "- ";
      const [first, ...rest] = item.content ?? [];
      let s = bullet + (first ? (first.type === "paragraph" ? inlineMd(first.content) : blockMd(first, ctx)) : "");
      for (const r of rest) s += "\n" + blockMd(r, ctx);
      return indent(s, " ".repeat(bullet.length > 6 ? 2 : bullet.length));
    })
    .join("\n");
}

function tableMd(n: PMNode): string {
  const rows = (n.content ?? []).map((r) => (r.content ?? []).map((c) => (c.content ?? []).map((p) => inlineMd(p.content, true)).join("<br>")));
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? "");
  const line = (r: string[]) => `| ${pad(r).join(" | ")} |`;
  const [head, ...body] = rows;
  return [line(head), `| ${Array(width).fill("---").join(" | ")} |`, ...body.map(line)].join("\n");
}

function blockMd(n: PMNode, ctx: { sketch: number; diagram: number }): string {
  switch (n.type) {
    case "paragraph":
      return inlineMd(n.content);
    case "heading":
      return `${"#".repeat(Number(n.attrs?.level ?? 1))} ${inlineMd(n.content)}`;
    case "bulletList":
    case "dashedList":
    case "orderedList":
    case "taskList":
      return listMd(n, ctx);
    case "table":
      return tableMd(n);
    case "codeBlock": {
      const body = (n.content ?? []).map((c) => c.text ?? "").join("");
      const fence = body.includes("```") ? "~~~~" : "```";
      return `${fence}${String(n.attrs?.language ?? "")}\n${body}\n${fence}`;
    }
    case "blockquote":
      return (n.content ?? [])
        .map((c) => blockMd(c, ctx))
        .join("\n\n")
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
    case "horizontalRule":
      return "---";
    case "image":
      return `![${String(n.attrs?.alt ?? "")}](${String(n.attrs?.src ?? "")})`;
    case "fileAttachment":
      return `[${String(n.attrs?.name ?? "file")}](${String(n.attrs?.href ?? "")})`;
    case "diagram": {
      ctx.diagram++;
      return "```diagram\n" + JSON.stringify({ nodes: n.attrs?.nodes ?? [], edges: n.attrs?.edges ?? [] }) + "\n```";
    }
    case "sketch":
      return `<!-- sketch:${ctx.sketch++} -->`;
    default:
      return (n.content ?? []).map((c) => blockMd(c, ctx)).join("\n\n");
  }
}

/** Converts a note doc to Markdown. `title` adds a leading "# Title" line. */
export function docToMarkdown(doc: NoteDoc | null | undefined, title?: string): string {
  const ctx = { sketch: 0, diagram: 0 };
  const body = ((doc?.content ?? []) as PMNode[])
    .map((n) => blockMd(n, ctx))
    .filter((s, i, arr) => s !== "" || (i > 0 && i < arr.length - 1))
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return title ? `# ${title}\n\n${body}`.trim() + "\n" : body + "\n";
}
