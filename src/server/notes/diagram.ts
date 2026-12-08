// Diagram helpers: text form parser and dagre auto-layout. Pure; used by MCP and the editor.
import dagre from "@dagrejs/dagre";
import type { Diagram, DiagramEdge, DiagramNode, DiagramShape } from "./doc";

/** Approximate rendered size of a node (matches the editor's node styles). */
export function nodeSize(n: Pick<DiagramNode, "type" | "data">) {
  const len = Math.max(n.data.label.length, (n.data.sub ?? "").length * 0.85);
  if (n.type === "decision") {
    const w = Math.max(120, Math.min(220, len * 7.5 + 70));
    return { width: w, height: Math.round(w * 0.62) };
  }
  return { width: Math.max(120, Math.min(240, Math.round(len * 7.4 + 36))), height: n.data.sub ? 58 : 42 };
}

export function layoutDiagram(
  d: Diagram,
  direction: "LR" | "TB" = "LR",
  /** Measured sizes from the editor; falls back to an estimate. */
  sizes?: Record<string, { width: number; height: number }>,
): Diagram {
  const sizeOf = (n: DiagramNode) => sizes?.[n.id] ?? nodeSize(n);
  if (!d.nodes.length) return d;
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: direction, nodesep: 36, ranksep: 70, edgesep: 20, marginx: 24, marginy: 24 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of d.nodes) {
    const s = sizeOf(n);
    g.setNode(n.id, { width: s.width, height: s.height });
  }
  for (const e of d.edges) {
    if (g.hasNode(e.source) && g.hasNode(e.target)) {
      g.setEdge(e.source, e.target, { width: e.label ? e.label.length * 6.5 + 12 : 0, height: e.label ? 18 : 0, labelpos: "c" }, e.id);
    }
  }
  dagre.layout(g);
  const horizontal = direction === "LR";
  return {
    nodes: d.nodes.map((n) => {
      const p = g.node(n.id);
      const s = sizeOf(n);
      const sized = sizes?.[n.id] ? { width: n.width, height: n.height } : { width: s.width, height: s.height };
      return { ...n, ...sized, position: { x: Math.round(p.x - s.width / 2), y: Math.round(p.y - s.height / 2) } };
    }),
    edges: d.edges.map((e) => ({
      ...e,
      sourceHandle: e.sourceHandle ?? (horizontal ? "r" : "b"),
      targetHandle: e.targetHandle ?? (horizontal ? "l" : "t"),
    })),
  };
}

const ARROW = /\s*(-\.\|([^|]*)\|\.?->|-\|([^|]*)\|->|-\.->|-->|==>|->)\s*/g;

function parseNodeToken(raw: string): { key: string; type: DiagramShape; label: string; sub?: string } | null {
  let s = raw.trim();
  if (!s) return null;
  let type: DiagramShape = "box";
  const wrap = (open: string, close: string) => s.startsWith(open) && s.endsWith(close) && s.length > open.length + close.length;
  if (wrap("{", "}")) {
    type = "decision";
    s = s.slice(1, -1);
  } else if (wrap("[", "]")) {
    type = "box";
    s = s.slice(1, -1);
  } else if (wrap("(", ")")) {
    type = "rounded";
    s = s.slice(1, -1);
  } else if (/^note:/i.test(s)) {
    type = "note";
    s = s.slice(5);
  } else if (s.endsWith("?")) type = "decision";
  const [label, sub] = s.split(/\s+\|\s+/, 2).map((x) => x.trim());
  if (!label) return null;
  return { key: label.toLowerCase(), type, label, sub: sub || undefined };
}

/**
 * Parses the simple text form, e.g.
 *   "Request -> Approval -> Data room; Approval -.-> Escalate (48 h)"
 * Statements are separated by ";" or new lines. Arrows: "->" / "-->" solid, "-.->" dashed,
 * "-|label|->" and "-.|label|.->" with a label. Shapes: [box], (rounded), {decision}, "note: text";
 * a label ending in "?" is a decision. "Label | subtitle" adds a small second line.
 */
export function parseDiagramText(text: string): Diagram {
  const nodes = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];
  const ensure = (tok: string) => {
    const p = parseNodeToken(tok);
    if (!p) return null;
    const existing = nodes.get(p.key);
    if (existing) {
      // A later, more specific shape wins (e.g. "{Approved?}" after "Approved?").
      if (p.type !== "box") existing.type = p.type;
      if (p.sub) existing.data.sub = p.sub;
      return existing;
    }
    const n: DiagramNode = { id: `n${nodes.size + 1}`, type: p.type, position: { x: 0, y: 0 }, data: { label: p.label, sub: p.sub } };
    if (!n.data.sub) delete n.data.sub;
    nodes.set(p.key, n);
    return n;
  };
  for (const stmt of text.split(/[;\n]/)) {
    if (!stmt.trim()) continue;
    const parts: { tok: string; arrow?: { dashed: boolean; label?: string } }[] = [];
    let last = 0;
    for (const m of stmt.matchAll(ARROW)) {
      parts.push({ tok: stmt.slice(last, m.index) });
      const a = m[1];
      const label = (m[2] ?? m[3])?.trim();
      parts[parts.length - 1].arrow = { dashed: a.startsWith("-."), label: label || undefined };
      last = m.index! + m[0].length;
    }
    parts.push({ tok: stmt.slice(last) });
    let prev: DiagramNode | null = null;
    let prevArrow: { dashed: boolean; label?: string } | undefined;
    for (const p of parts) {
      const n = ensure(p.tok);
      if (n && prev && prevArrow) {
        const e: DiagramEdge = { id: `e${edges.length + 1}`, source: prev.id, target: n.id };
        if (prevArrow.dashed) e.dashed = true;
        if (prevArrow.label) e.label = prevArrow.label;
        edges.push(e);
      }
      prev = n;
      prevArrow = p.arrow;
    }
  }
  return { nodes: [...nodes.values()], edges };
}

export type DiagramInput = {
  nodes: (Partial<Omit<DiagramNode, "data">> & { label?: string; data?: Partial<DiagramNode["data"]> })[];
  edges?: Partial<DiagramEdge>[];
};

/** Accepts either the text form or a {nodes, edges} object (positions optional) and returns a laid-out diagram. */
export function normalizeDiagram(
  input: string | DiagramInput,
  opts: { layout?: boolean; direction?: "LR" | "TB" } = {},
): Diagram {
  if (typeof input === "string") return layoutDiagram(parseDiagramText(input), opts.direction);
  const nodes: DiagramNode[] = input.nodes.map((n, i) => {
    const raw = n;
    const label = raw.data?.label ?? raw.label ?? raw.id ?? `Node ${i + 1}`;
    return {
      id: String(raw.id ?? `n${i + 1}`),
      type: (["box", "rounded", "decision", "note"] as const).includes(raw.type as DiagramShape) ? (raw.type as DiagramShape) : "box",
      position: raw.position ?? { x: 0, y: 0 },
      data: { label, ...(raw.data?.sub ? { sub: raw.data.sub } : {}), ...(raw.data?.tone ? { tone: raw.data.tone } : {}) },
    };
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges: DiagramEdge[] = (input.edges ?? [])
    .filter((e) => e.source && e.target && ids.has(String(e.source)) && ids.has(String(e.target)))
    .map((e, i) => ({
      id: String(e.id ?? `e${i + 1}`),
      source: String(e.source),
      target: String(e.target),
      ...(e.label ? { label: e.label } : {}),
      ...(e.dashed ? { dashed: true } : {}),
    }));
  const hasPositions = input.nodes.every((n) => n.position);
  const d = { nodes, edges };
  return opts.layout === false || (opts.layout === undefined && hasPositions) ? d : layoutDiagram(d, opts.direction);
}
