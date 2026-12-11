// Free dashboard grid (replaces the S/M/L/XL picker). Pure: no React, no server imports, so the
// overview UI, the server actions, the MCP tools and the tests all share the same math.
//
// The desktop layout is a 12-column grid of fixed rows. Each widget occupies a rectangle
// { x, y, w, h } in grid cells. Gravity pulls every widget up (vertical compaction), so there
// are never empty rows; moving or resizing pushes the widgets it hits down (or swaps them into
// the freed spot), then everything is compacted again.
//
// Phone layout: one column, full width, reorder only. Items keep x = 0, w = 12 and are ordered
// by y. Tiles take their natural height there, so `h` only orders them.
//
// Size mapping (each widget still renders by `size`, VITA-132). The size follows the occupied area:
//   width  w <= 3 -> S,  w = 4 -> M,  w = 5..6 -> L,  w >= 7 -> XL
//   tall   h >= 7 (>= 432 px) moves S -> M and M -> L (a tall narrow tile has room for the list
//          the next size adds; L never becomes XL by height because XL adds side-by-side columns)
//   then   the nearest size the widget supports (smaller first).
// On the phone every tile is full width; it shows the size the widget has on the desktop layout
// (or its default size), so both layouts show the same content density.

export type Size = "S" | "M" | "L" | "XL";
export const SIZES: Size[] = ["S", "M", "L", "XL"];
export type Device = "desktop" | "phone";

export type GridItem = { widget: string; x: number; y: number; w: number; h: number };

export const GRID_COLS = 12;
/** Height of one grid row in px, and the gap between cells. One row + gap = 64 px. */
export const ROW_UNIT = 48;
export const GAP = 16;
export const MIN_H = 3;
export const MAX_H = 12;

/** Narrowest width (cells) at which a size is shown; also the width a size alias resizes to. */
export const SIZE_W: Record<Size, number> = { S: 3, M: 4, L: 6, XL: 8 };
const MIN_W_OF: Record<Size, number> = { S: 3, M: 4, L: 5, XL: 7 };
export const TALL_H = 7;

export type WidgetMeta = { id: string; sizes: Size[] };

export class LayoutError extends Error {}

/** Size a widget shows for a tile of w x h cells (see the mapping above). */
export function sizeFor(sizes: Size[], w: number, h: number): Size {
  let i = w >= 7 ? 3 : w >= 5 ? 2 : w >= 4 ? 1 : 0;
  if (h >= TALL_H && i < 2) i++;
  return nearestSize(sizes, SIZES[i]);
}

/** The supported size closest to `want`, preferring the smaller one. */
export function nearestSize(sizes: Size[], want: Size): Size {
  if (!sizes.length || sizes.includes(want)) return want;
  const at = SIZES.indexOf(want);
  for (let d = 1; d < SIZES.length; d++) {
    const lo = SIZES[at - d];
    if (lo && sizes.includes(lo)) return lo;
    const hi = SIZES[at + d];
    if (hi && sizes.includes(hi)) return hi;
  }
  return sizes[0];
}

/** Narrowest width a widget may take: the first width at which its smallest size shows. */
export function minWFor(sizes: Size[]): number {
  const smallest = SIZES.find((s) => sizes.includes(s)) ?? "S";
  return MIN_W_OF[smallest];
}

/** Height in px of a tile that is `h` rows tall. */
export const pxHeight = (h: number) => h * ROW_UNIT + (h - 1) * GAP;

/* ------------------------------------------------------------------ geometry */

export const collides = (a: GridItem, b: GridItem) =>
  a.widget !== b.widget && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Reading order: top to bottom, then left to right. */
export const byPosition = (a: GridItem, b: GridItem) => a.y - b.y || a.x - b.x;

export const bottom = (items: GridItem[]) => items.reduce((m, i) => Math.max(m, i.y + i.h), 0);

/**
 * Gravity: every item moves up as far as it can, in reading order. `fixed` stays where it is
 * (the item under the pointer while dragging, so the others flow around it).
 */
export function compact(items: GridItem[], fixed?: string): GridItem[] {
  const placed: GridItem[] = [];
  const pin = items.find((i) => i.widget === fixed);
  if (pin) placed.push({ ...pin });
  for (const it of [...items].sort(byPosition)) {
    if (it.widget === fixed) continue;
    const c = { ...it };
    // Only pinned/earlier items are in `placed`, so there is no collision below the start.
    while (c.y > 0 && !placed.some((p) => collides(p, { ...c, y: c.y - 1 }))) c.y--;
    while (placed.some((p) => collides(p, c))) c.y++;
    placed.push(c);
  }
  return order(items, placed);
}

/** Keeps the caller's array order (stable keys and DOM order for animations). */
function order(original: GridItem[], next: GridItem[]) {
  const map = new Map(next.map((i) => [i.widget, i]));
  return original.map((o) => map.get(o.widget)!).filter(Boolean);
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function fits(items: GridItem[], c: GridItem) {
  return c.x >= 0 && c.x + c.w <= GRID_COLS && c.y >= 0 && !items.some((p) => collides(p, c));
}

/**
 * Puts `moved` (resized or newly placed) where it is and pushes whatever it covers down, then
 * gravity runs with `moved` pinned, then once more for everything.
 */
function settle(items: GridItem[], moved: GridItem): GridItem[] {
  const placed: GridItem[] = [moved];
  const queue = [...items].filter((i) => i.widget !== moved.widget).sort(byPosition);
  queue.forEach((it, n) => placed.push(makeRoom(it, placed, queue.slice(n + 1))));
  return compact(compact(order(items, placed), moved.widget));
}

/**
 * Where a widget that is in the way goes: it stays if nothing covers it; else it slides sideways
 * within its row into space that is really free (nearest first), else it is pushed down.
 */
function makeRoom(it: GridItem, placed: GridItem[], waiting: GridItem[]): GridItem {
  const c = { ...it };
  if (!placed.some((p) => collides(p, c))) return c;
  const xs = Array.from({ length: GRID_COLS - c.w + 1 }, (_, x) => x)
    .filter((x) => x !== c.x)
    .sort((a, b) => Math.abs(a - c.x) - Math.abs(b - c.x));
  for (const x of xs) {
    const side = { ...c, x };
    if (fits(placed, side) && !waiting.some((o) => collides(o, side))) return side;
  }
  while (placed.some((p) => collides(p, c))) c.y++;
  return c;
}

/**
 * Layout while dragging: `widget` pinned at (x, y), the others make room and flow up. The first
 * widget it covers takes the spot it left when that fits (dragging onto a neighbour trades
 * places, also sideways); anything else it covers slides into free space in its row or moves down.
 */
export function dragPreview(items: GridItem[], widget: string, x: number, y: number): GridItem[] {
  const cur = items.find((i) => i.widget === widget);
  if (!cur) return items;
  const moved = { ...cur, x: clamp(Math.round(x), 0, GRID_COLS - cur.w), y: Math.max(0, Math.round(y)) };
  const placed: GridItem[] = [moved];
  let swapFree = true;
  const queue = [...items].filter((i) => i.widget !== widget).sort(byPosition);
  queue.forEach((it, n) => {
    const swap = { ...it, x: cur.x, y: cur.y };
    if (swapFree && placed.some((p) => collides(p, it)) && fits(placed, swap)) {
      swapFree = false;
      placed.push(swap);
    } else placed.push(makeRoom(it, placed, queue.slice(n + 1)));
  });
  return compact(order(items, placed), widget);
}

/** Final layout for a drop at (x, y): the drag preview, then gravity for the moved widget too. */
export function moveTo(items: GridItem[], widget: string, x: number, y: number): GridItem[] {
  if (!items.some((i) => i.widget === widget)) throw new LayoutError(`"${widget}" is not on the dashboard.`);
  return compact(dragPreview(items, widget, x, y));
}

/** Resize to w x h cells (clamped to the grid and the widget's minimum), others make room. */
export function resizeTo(items: GridItem[], widget: string, w: number, h: number, minW = 1): GridItem[] {
  const cur = items.find((i) => i.widget === widget);
  if (!cur) throw new LayoutError(`"${widget}" is not on the dashboard.`);
  const nw = clamp(Math.round(w), Math.min(minW, GRID_COLS), GRID_COLS);
  const resized = {
    ...cur,
    w: nw,
    h: clamp(Math.round(h), MIN_H, MAX_H),
    x: Math.min(cur.x, GRID_COLS - nw),
  };
  return settle(items, resized);
}

/** First free spot (reading order) for a w x h tile, else below everything. */
export function firstFit(items: GridItem[], w: number, h: number): { x: number; y: number } {
  const end = bottom(items);
  for (let y = 0; y <= end; y++)
    for (let x = 0; x + w <= GRID_COLS; x++) if (fits(items, { widget: "\0", x, y, w, h })) return { x, y };
  return { x: 0, y: end };
}

/** Default rectangle for a widget that is added (its place in the default layout, else its middle size). */
export function defaultRect(meta: WidgetMeta): { w: number; h: number } {
  const d = DEFAULT_DESKTOP.find((e) => e.widget === meta.id);
  if (d) return { w: d.w, h: d.h };
  const size = meta.sizes[Math.floor((meta.sizes.length - 1) / 2)] ?? "M";
  return { w: Math.max(SIZE_W[size], minWFor(meta.sizes)), h: NATURAL_H[meta.id] ?? 4 };
}

export function addItem(
  items: GridItem[],
  meta: WidgetMeta,
  opts: { w?: number; h?: number; x?: number; y?: number } = {},
): GridItem[] {
  if (items.some((i) => i.widget === meta.id)) throw new LayoutError(`"${meta.id}" is already on the dashboard.`);
  const def = defaultRect(meta);
  const w = clamp(Math.round(opts.w ?? def.w), minWFor(meta.sizes), GRID_COLS);
  const h = clamp(Math.round(opts.h ?? def.h), MIN_H, MAX_H);
  if (opts.x !== undefined || opts.y !== undefined) {
    const it = { widget: meta.id, w, h, x: clamp(opts.x ?? 0, 0, GRID_COLS - w), y: Math.max(0, opts.y ?? 0) };
    return settle([...items, it], it);
  }
  const at = firstFit(items, w, h);
  return [...items, { widget: meta.id, w, h, ...at }];
}

export function removeItem(items: GridItem[], widget: string): GridItem[] {
  if (!items.some((i) => i.widget === widget)) throw new LayoutError(`"${widget}" is not on the dashboard.`);
  return compact(items.filter((i) => i.widget !== widget));
}

/**
 * Keyboard move: the nearest step in a direction that changes the layout. Up/down walk past
 * neighbours (a single row step is often undone by gravity), left/right one column at a time.
 */
export function nudge(items: GridItem[], widget: string, dx: number, dy: number): GridItem[] {
  const cur = items.find((i) => i.widget === widget);
  if (!cur) return items;
  // Only a layout where the focused widget itself went that way counts (gravity can put it back
  // while a neighbour shifts instead, which must not be reported as a move).
  const went = (next: GridItem[]) => {
    const n = next.find((i) => i.widget === widget)!;
    return dx > 0 ? n.x > cur.x : dx < 0 ? n.x < cur.x : dy > 0 ? n.y > cur.y : n.y < cur.y;
  };
  // The nearest neighbour in that direction (overlapping on the other axis): trade places with it,
  // like dropping onto it with the mouse, instead of a one-cell overlap that pushes it a row down.
  const overlapX = (o: GridItem) => o.x < cur.x + cur.w && cur.x < o.x + o.w;
  const overlapY = (o: GridItem) => o.y < cur.y + cur.h && cur.y < o.y + o.h;
  const others = items.filter((o) => o.widget !== widget);
  const ahead = others
    .filter((o) =>
      dx > 0 ? overlapY(o) && o.x >= cur.x + cur.w
      : dx < 0 ? overlapY(o) && o.x + o.w <= cur.x
      : dy > 0 ? overlapX(o) && o.y >= cur.y + cur.h
      : overlapX(o) && o.y + o.h <= cur.y,
    )
    .sort((a, b) => (dx ? Math.abs(a.x - cur.x) - Math.abs(b.x - cur.x) : Math.abs(a.y - cur.y) - Math.abs(b.y - cur.y)))[0];
  const targets: { x: number; y: number }[] = [];
  // Free space next to it in that direction: slide one column first.
  if (dx && !(ahead && (dx > 0 ? ahead.x === cur.x + cur.w : ahead.x + ahead.w === cur.x)))
    targets.push({ x: cur.x + dx, y: cur.y });
  if (ahead) {
    if (dx > 0) targets.push({ x: Math.min(ahead.x + ahead.w - cur.w, GRID_COLS - cur.w), y: cur.y });
    else if (dx < 0) targets.push({ x: ahead.x, y: cur.y });
    else if (dy > 0) targets.push({ x: cur.x, y: ahead.y + ahead.h - cur.h }, { x: cur.x, y: ahead.y });
    else targets.push({ x: cur.x, y: ahead.y });
  }
  // Fallback: walk one cell at a time until the widget really moves.
  const limit = bottom(items) + 1;
  for (let step = 1; step <= limit; step++) targets.push({ x: cur.x + dx * step, y: cur.y + dy * step });
  for (const t of targets) {
    if (t.x < 0 || t.x + cur.w > GRID_COLS || t.y < 0) continue;
    const next = moveTo(items, widget, t.x, t.y);
    if (went(next)) return next;
  }
  return items;
}

/* ------------------------------------------------------------------ phone (one column) */

/** Phone layout in order: x = 0, w = 12, stacked by y. */
export function stack(items: GridItem[]): GridItem[] {
  let y = 0;
  return [...items].sort(byPosition).map((i) => {
    const it = { ...i, x: 0, w: GRID_COLS, y };
    y += it.h;
    return it;
  });
}

export function moveIndex(items: GridItem[], widget: string, index: number): GridItem[] {
  const list = stack(items);
  const from = list.findIndex((i) => i.widget === widget);
  if (from < 0) throw new LayoutError(`"${widget}" is not on the dashboard.`);
  const [it] = list.splice(from, 1);
  list.splice(clamp(index, 0, list.length), 0, it);
  return stack(list.map((i, n) => ({ ...i, y: n })));
}

/* ------------------------------------------------------------------ validation */

/**
 * Makes any stored or submitted layout valid: drops unknown widgets and duplicates, clamps sizes
 * to the grid and each widget's minimum, resolves overlaps (later items move down) and compacts.
 */
export function sanitize(items: GridItem[], metas: WidgetMeta[], device: Device): GridItem[] {
  const seen = new Set<string>();
  const clean: GridItem[] = [];
  for (const e of items) {
    const m = metas.find((w) => w.id === e.widget);
    if (!m || seen.has(e.widget)) continue;
    seen.add(e.widget);
    const n = (v: number, d: number) => (Number.isFinite(v) ? Math.round(v) : d);
    const w = clamp(n(e.w, SIZE_W.M), minWFor(m.sizes), GRID_COLS);
    clean.push({
      widget: e.widget,
      w,
      h: clamp(n(e.h, 4), MIN_H, MAX_H),
      x: clamp(n(e.x, 0), 0, GRID_COLS - w),
      y: Math.max(0, n(e.y, 0)),
    });
  }
  if (device === "phone") return stack(clean);
  const placed: GridItem[] = [];
  for (const it of [...clean].sort(byPosition)) {
    const c = { ...it };
    while (placed.some((p) => collides(p, c))) c.y++;
    placed.push(c);
  }
  return compact(order(clean, placed));
}

/* ------------------------------------------------------------------ legacy rows (S/M/L/XL) */

/** A row of the old layout: size picker + columns + 160 px row units, packed in order. */
export type LegacyEntry = { widget: string; size: Size; cols: number; rows: number };

/**
 * Natural height in rows of each widget's tile, measured with sample data at 1440 px. Used to
 * convert the old rows (whose height grew with their content) and as the height of new tiles.
 */
export const NATURAL_H: Record<string, number> = {
  news: 7,
  projects: 6,
  calendar: 5,
  reading: 4,
  reminders: 4,
  mail: 6,
  notes: 4,
  analytics: 4,
};

/**
 * Converts an old layout to grid rectangles without changing how it looked: the old packing
 * (rows of exactly 12 columns, leftover columns to the last widget of the row, a row as tall as
 * its tallest widget) becomes x / y / w / h. Phone rows become a stack in the same order.
 */
export function fromLegacy(entries: LegacyEntry[], device: Device): GridItem[] {
  const tall = (e: LegacyEntry) => Math.max(NATURAL_H[e.widget] ?? 4, e.rows >= 2 ? 6 : MIN_H);
  if (device === "phone")
    return stack(entries.map((e, i) => ({ widget: e.widget, x: 0, y: i, w: GRID_COLS, h: tall(e) })));
  const out: GridItem[] = [];
  let row: { e: LegacyEntry; x: number; span: number }[] = [];
  let used = 0;
  let y = 0;
  const flush = () => {
    if (!row.length) return;
    row[row.length - 1].span += GRID_COLS - used;
    const h = Math.max(...row.map((r) => tall(r.e)));
    for (const r of row) out.push({ widget: r.e.widget, x: r.x, y, w: r.span, h });
    y += h;
    row = [];
    used = 0;
  };
  for (const e of entries) {
    const span = clamp(Math.round(e.cols) || SIZE_W[e.size] || 4, 1, GRID_COLS);
    if (used + span > GRID_COLS) flush();
    row.push({ e, x: used, span });
    used += span;
  }
  flush();
  return out;
}

/** A stored row: the rectangle may still be empty (written before migration 0003). */
export type StoredRow = {
  widget: string;
  x: number | null;
  y: number | null;
  w: number | null;
  h: number | null;
  size: string;
  cols: number;
  rows: number;
};

/**
 * Turns stored rows into rectangles. Rows that already have x/y/w/h keep them; old S/M/L/XL rows
 * get the place the old row packing gave them (see `fromLegacy`). Mixed tables (an old build
 * added a widget after the upgrade) put the old rows below the new ones, in their order.
 */
export function convertRows(rows: StoredRow[], device: Device): GridItem[] {
  const done: GridItem[] = rows
    .filter((r) => r.x != null && r.y != null && r.w != null && r.h != null)
    .map((r) => ({ widget: r.widget, x: r.x!, y: r.y!, w: r.w!, h: r.h! }));
  const old: LegacyEntry[] = rows
    .filter((r) => r.x == null || r.y == null || r.w == null || r.h == null)
    .map((r) => ({
      widget: r.widget,
      size: (SIZES as string[]).includes(r.size) ? (r.size as Size) : "M",
      cols: r.cols,
      rows: r.rows,
    }));
  const below = done.reduce((m, i) => Math.max(m, i.y + i.h), 0);
  return [...done, ...fromLegacy(old, device).map((g) => ({ ...g, y: g.y + below }))];
}

/** The legacy columns still written next to x/y/w/h, so an older build can read the table. */
export function toLegacy(it: GridItem, sizes: Size[]): LegacyEntry {
  return { widget: it.widget, size: sizeFor(sizes, it.w, it.h), cols: it.w, rows: it.h >= 6 ? 2 : 1 };
}

/** Default layout from the design (VITA-132), three rows. "Reset to default" uses exactly this. */
export const DEFAULT_LEGACY: LegacyEntry[] = [
  { widget: "news", size: "XL", cols: 7, rows: 1 },
  { widget: "projects", size: "L", cols: 5, rows: 1 },
  { widget: "calendar", size: "L", cols: 6, rows: 1 },
  { widget: "reading", size: "S", cols: 3, rows: 1 },
  { widget: "reminders", size: "S", cols: 3, rows: 1 },
  { widget: "mail", size: "L", cols: 5, rows: 1 },
  { widget: "notes", size: "S", cols: 3, rows: 1 },
  { widget: "analytics", size: "M", cols: 4, rows: 1 },
];
export const DEFAULT_DESKTOP: GridItem[] = fromLegacy(DEFAULT_LEGACY, "desktop");

export const defaultLayout = (device: Device): GridItem[] =>
  device === "phone" ? fromLegacy(DEFAULT_LEGACY, "phone") : DEFAULT_DESKTOP.map((e) => ({ ...e }));

/**
 * Size a tile shows on a device: on the desktop from its own area; on the phone (always full
 * width) the size the widget has on the desktop layout, else in the default layout, else M.
 */
export function displaySize(sizes: Size[], device: Device, it: GridItem, desktop: GridItem[]): Size {
  if (device === "desktop") return sizeFor(sizes, it.w, it.h);
  const d = desktop.find((e) => e.widget === it.widget) ?? DEFAULT_DESKTOP.find((e) => e.widget === it.widget);
  return d ? sizeFor(sizes, d.w, d.h) : nearestSize(sizes, "M");
}

export const SIZE_NAME: Record<Size, string> = { S: "Small", M: "Medium", L: "Large", XL: "Extra large" };
