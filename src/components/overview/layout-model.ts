// Pure dashboard layout model (VITA-132). Shared by the overview UI, server actions and MCP tools.
// No server or React imports here so it can run in the browser and in tests.

export type Device = "desktop" | "phone";
export type Size = "S" | "M" | "L" | "XL";
export const SIZES: Size[] = ["S", "M", "L", "XL"];

export type LayoutEntry = { widget: string; size: Size; cols: number; rows: number };

export const GRID_COLS = 12;
export const ROW_UNIT = 160;
export const GAP = 16;

/** Columns (of 12) per size when a widget is resized. XL may be stretched to 12 by row packing. */
export const COLS_FOR: Record<Size, number> = { S: 3, M: 4, L: 6, XL: 8 };

/** Default layout from the design (VITA-132). "Reset to default" uses exactly this. */
export const DEFAULT_DESKTOP: LayoutEntry[] = [
  { widget: "news", size: "XL", cols: 7, rows: 1 },
  { widget: "projects", size: "L", cols: 5, rows: 1 },
  { widget: "calendar", size: "L", cols: 6, rows: 1 },
  { widget: "reading", size: "S", cols: 3, rows: 1 },
  { widget: "reminders", size: "S", cols: 3, rows: 1 },
  { widget: "mail", size: "L", cols: 5, rows: 1 },
  { widget: "notes", size: "S", cols: 3, rows: 1 },
  { widget: "analytics", size: "M", cols: 4, rows: 1 },
];

/**
 * Widgets that no longer exist. Stored layouts still holding them are cleaned up on the next
 * overview load (`pruneRetiredWidgets` in src/server/dashboard.ts). "assistant" only showed MCP
 * call counts and linked to settings; that list lives in Settings › Claude and MCP now.
 */
export const RETIRED_WIDGETS = ["assistant"];

/** Phone: same order, full width. */
export const defaultLayout = (device: Device): LayoutEntry[] =>
  device === "phone" ? DEFAULT_DESKTOP.map((e) => ({ ...e, cols: GRID_COLS })) : DEFAULT_DESKTOP.map((e) => ({ ...e }));

export type Packed = LayoutEntry & { span: number; rowIndex: number; rowHeight: number };

/**
 * Packs entries into rows of 12 columns in layout order. A widget that doesn't fit
 * starts a new row; leftover columns go to the last widget in the row, so every row
 * is exactly 12 wide (no gaps, rows aligned). All widgets in a row share its height.
 */
export function packRows(entries: LayoutEntry[]): Packed[] {
  const out: Packed[] = [];
  let row: Packed[] = [];
  let used = 0;
  let rowIndex = 0;
  const flush = () => {
    if (!row.length) return;
    row[row.length - 1].span += GRID_COLS - used;
    const h = Math.max(...row.map((r) => r.rows));
    for (const r of row) r.rowHeight = h;
    out.push(...row);
    row = [];
    used = 0;
    rowIndex++;
  };
  for (const e of entries) {
    const span = clamp(e.cols, 1, GRID_COLS);
    if (used + span > GRID_COLS) flush();
    row.push({ ...e, span, rowIndex, rowHeight: e.rows });
    used += span;
  }
  flush();
  return out;
}

/** Minimum height in px for a row that is `units` tall. */
export const rowMinHeight = (units: number) => units * ROW_UNIT + (units - 1) * GAP;

export type WidgetMeta = { id: string; sizes: Size[]; heights?: number[] };

export class LayoutError extends Error {}

function meta(widgets: WidgetMeta[], id: string) {
  const m = widgets.find((w) => w.id === id);
  if (!m) throw new LayoutError(`Unknown widget "${id}". Known: ${widgets.map((w) => w.id).join(", ")}.`);
  return m;
}

/** Default size for a widget that is added: the size it has in the default layout, else its middle size. */
export function defaultSizeFor(w: WidgetMeta): Size {
  const d = DEFAULT_DESKTOP.find((e) => e.widget === w.id);
  if (d && w.sizes.includes(d.size)) return d.size;
  return w.sizes[Math.floor((w.sizes.length - 1) / 2)] ?? "M";
}

export function colsFor(size: Size, device: Device) {
  return device === "phone" ? GRID_COLS : COLS_FOR[size];
}

export function addEntry(
  layout: LayoutEntry[],
  widgets: WidgetMeta[],
  device: Device,
  opts: { widget: string; size?: Size; index?: number; after?: string; before?: string },
): LayoutEntry[] {
  const m = meta(widgets, opts.widget);
  if (layout.some((e) => e.widget === opts.widget))
    throw new LayoutError(`"${opts.widget}" is already on the dashboard.`);
  const size = opts.size ?? defaultSizeFor(m);
  if (!m.sizes.includes(size))
    throw new LayoutError(`"${opts.widget}" supports sizes ${m.sizes.join(", ")}, not ${size}.`);
  const entry: LayoutEntry = { widget: opts.widget, size, cols: colsFor(size, device), rows: 1 };
  const index = resolveIndex(layout, opts);
  const next = [...layout];
  next.splice(index, 0, entry);
  return next;
}

function resolveIndex(layout: LayoutEntry[], opts: { index?: number; after?: string; before?: string }) {
  if (opts.after) {
    const i = layout.findIndex((e) => e.widget === opts.after);
    if (i < 0) throw new LayoutError(`"${opts.after}" is not on the dashboard.`);
    return i + 1;
  }
  if (opts.before) {
    const i = layout.findIndex((e) => e.widget === opts.before);
    if (i < 0) throw new LayoutError(`"${opts.before}" is not on the dashboard.`);
    return i;
  }
  return clamp(opts.index ?? layout.length, 0, layout.length);
}

export function removeEntry(layout: LayoutEntry[], widget: string): LayoutEntry[] {
  if (!layout.some((e) => e.widget === widget)) throw new LayoutError(`"${widget}" is not on the dashboard.`);
  return layout.filter((e) => e.widget !== widget);
}

export function resizeEntry(
  layout: LayoutEntry[],
  widgets: WidgetMeta[],
  device: Device,
  widget: string,
  size: Size,
  rows?: number,
): LayoutEntry[] {
  const m = meta(widgets, widget);
  if (!m.sizes.includes(size)) throw new LayoutError(`"${widget}" supports sizes ${m.sizes.join(", ")}, not ${size}.`);
  const heights = m.heights ?? [1];
  if (rows !== undefined && !heights.includes(rows))
    throw new LayoutError(`"${widget}" supports heights ${heights.join(", ")}, not ${rows}.`);
  if (!layout.some((e) => e.widget === widget)) throw new LayoutError(`"${widget}" is not on the dashboard.`);
  return layout.map((e) =>
    e.widget === widget
      ? { ...e, size, cols: colsFor(size, device), rows: rows ?? (heights.includes(e.rows) ? e.rows : 1) }
      : e,
  );
}

export function moveEntry(
  layout: LayoutEntry[],
  widget: string,
  to: { index?: number; after?: string; before?: string },
): LayoutEntry[] {
  const from = layout.findIndex((e) => e.widget === widget);
  if (from < 0) throw new LayoutError(`"${widget}" is not on the dashboard.`);
  const rest = layout.filter((e) => e.widget !== widget);
  const index = resolveIndex(rest, to);
  rest.splice(index, 0, layout[from]);
  return rest;
}

/** Drops unknown widgets, duplicates and unsupported sizes (e.g. a module was removed from the code). */
export function sanitize(layout: LayoutEntry[], widgets: WidgetMeta[], device: Device): LayoutEntry[] {
  const seen = new Set<string>();
  const out: LayoutEntry[] = [];
  for (const e of layout) {
    const m = widgets.find((w) => w.id === e.widget);
    if (!m || seen.has(e.widget)) continue;
    seen.add(e.widget);
    const size = m.sizes.includes(e.size) ? e.size : defaultSizeFor(m);
    const cols =
      device === "phone" ? GRID_COLS : size === e.size ? clamp(Math.round(e.cols), 1, GRID_COLS) : COLS_FOR[size];
    const rows = (m.heights ?? [1]).includes(e.rows) ? e.rows : 1;
    out.push({ widget: e.widget, size, cols, rows });
  }
  return out;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

const WORDS = ["Nothing", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
/** "Three things need you." for the overview headline. */
export function urgentLine(n: number) {
  if (n <= 0) return "Nothing needs you right now.";
  const w = WORDS[n] ?? String(n);
  return n === 1 ? `${w} thing needs you.` : `${w} things need you.`;
}

/** One thing that needs the user, as shown on its tile's badge (VITA-141). */
export type AttentionItem = { key: string; n: number; one: string; many: string; href: string };

/** The non-zero items as phrases ("2 urgent news items"), in the given order. */
export function attentionPhrases(items: AttentionItem[]): { key: string; text: string; href: string }[] {
  return items
    .filter((i) => i.n > 0)
    .map((i) => ({ key: i.key, href: i.href, text: `${i.n} ${i.n === 1 ? i.one : i.many}` }));
}

/** "needs you." for exactly one single thing, otherwise "need you." */
export function attentionVerb(items: AttentionItem[]): string {
  const on = items.filter((i) => i.n > 0);
  return on.length === 1 && on[0].n === 1 ? "needs you." : "need you.";
}

/** Joins with commas and a final "and": ["a", "b", "c"] -> separators ["", ", ", " and "]. */
export function listSeparator(index: number, count: number): string {
  if (index === 0) return "";
  return index === count - 1 ? " and " : ", ";
}

/** The headline as plain text (for aria and tests). */
export function attentionSentence(items: AttentionItem[]): string {
  const p = attentionPhrases(items);
  if (!p.length) return "Nothing needs you right now.";
  return `${p.map((x, i) => listSeparator(i, p.length) + x.text).join("")} ${attentionVerb(items)}`;
}
