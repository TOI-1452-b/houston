import { describe, expect, it } from "vitest";
import {
  DEFAULT_DESKTOP,
  DEFAULT_LEGACY,
  GRID_COLS,
  addItem,
  bottom,
  collides,
  compact,
  convertRows,
  defaultLayout,
  displaySize,
  dragPreview,
  firstFit,
  fromLegacy,
  minWFor,
  moveIndex,
  moveTo,
  nudge,
  removeItem,
  resizeTo,
  sanitize,
  sizeFor,
  stack,
  type GridItem,
  type WidgetMeta,
} from "./grid";

const W: WidgetMeta[] = [
  { id: "news", sizes: ["M", "L", "XL"] },
  { id: "projects", sizes: ["S", "M", "L"] },
  { id: "calendar", sizes: ["S", "M", "L", "XL"] },
  { id: "mail", sizes: ["S", "M", "L"] },
  { id: "reading", sizes: ["S", "M"] },
  { id: "notes", sizes: ["S", "M", "L"] },
  { id: "reminders", sizes: ["S", "M", "L"] },
  { id: "analytics", sizes: ["M", "L", "XL"] },
];
const meta = (id: string) => W.find((w) => w.id === id)!;
const at = (l: GridItem[], id: string) => l.find((e) => e.widget === id)!;

/** No overlaps, inside the grid, and gravity applied (nothing can move up). */
function valid(l: GridItem[]) {
  for (const a of l) {
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w).toBeLessThanOrEqual(GRID_COLS);
    expect(a.y).toBeGreaterThanOrEqual(0);
    for (const b of l) expect(collides(a, b)).toBe(false);
  }
  expect(compact(l)).toEqual(l);
}

describe("sizeFor (size from the occupied area)", () => {
  it("follows the width", () => {
    const all = ["S", "M", "L", "XL"] as const;
    expect(sizeFor([...all], 2, 4)).toBe("S");
    expect(sizeFor([...all], 3, 4)).toBe("S");
    expect(sizeFor([...all], 4, 4)).toBe("M");
    expect(sizeFor([...all], 5, 4)).toBe("L");
    expect(sizeFor([...all], 6, 4)).toBe("L");
    expect(sizeFor([...all], 7, 4)).toBe("XL");
    expect(sizeFor([...all], 12, 4)).toBe("XL");
  });
  it("a tall tile shows one size more, but never XL by height", () => {
    expect(sizeFor(["S", "M", "L", "XL"], 3, 7)).toBe("M");
    expect(sizeFor(["S", "M", "L", "XL"], 4, 8)).toBe("L");
    expect(sizeFor(["S", "M", "L", "XL"], 6, 12)).toBe("L");
  });
  it("caps to the sizes a widget supports", () => {
    expect(sizeFor(["S", "M"], 12, 4)).toBe("M");
    expect(sizeFor(["M", "L", "XL"], 3, 4)).toBe("M");
  });
  it("keeps the sizes of the default layout", () => {
    const want = Object.fromEntries(DEFAULT_LEGACY.map((e) => [e.widget, e.size]));
    for (const e of DEFAULT_DESKTOP)
      expect([e.widget, sizeFor(meta(e.widget).sizes, e.w, e.h)]).toEqual([e.widget, want[e.widget]]);
  });
  it("phone tiles show their desktop size", () => {
    const desk = DEFAULT_DESKTOP;
    const p = defaultLayout("phone");
    expect(displaySize(meta("news").sizes, "phone", at(p, "news"), desk)).toBe("XL");
    expect(displaySize(meta("reading").sizes, "phone", at(p, "reading"), desk)).toBe("S");
  });
  it("minimum width is where the smallest size starts", () => {
    expect(minWFor(["S", "M"])).toBe(3);
    expect(minWFor(["M", "L", "XL"])).toBe(4);
  });
});

describe("legacy S/M/L/XL rows -> grid", () => {
  it("converts the default layout to the three rows of the design, each 12 wide", () => {
    expect(DEFAULT_DESKTOP).toEqual([
      { widget: "news", x: 0, y: 0, w: 7, h: 7 },
      { widget: "projects", x: 7, y: 0, w: 5, h: 7 },
      { widget: "calendar", x: 0, y: 7, w: 6, h: 5 },
      { widget: "reading", x: 6, y: 7, w: 3, h: 5 },
      { widget: "reminders", x: 9, y: 7, w: 3, h: 5 },
      { widget: "mail", x: 0, y: 12, w: 5, h: 6 },
      { widget: "notes", x: 5, y: 12, w: 3, h: 6 },
      { widget: "analytics", x: 8, y: 12, w: 4, h: 6 },
    ]);
    valid(DEFAULT_DESKTOP);
  });
  it("gives leftover columns to the last widget of a row, like the old packing", () => {
    const g = fromLegacy(
      [
        { widget: "news", size: "XL", cols: 8, rows: 1 },
        { widget: "reading", size: "S", cols: 3, rows: 1 },
        { widget: "mail", size: "L", cols: 6, rows: 1 },
      ],
      "desktop",
    );
    expect(g.map((e) => [e.widget, e.x, e.y, e.w])).toEqual([
      ["news", 0, 0, 8],
      ["reading", 8, 0, 4],
      ["mail", 0, 7, 12],
    ]);
    valid(g);
  });
  it("keeps tall (rows = 2) widgets at least 6 rows tall", () => {
    const g = fromLegacy([{ widget: "reading", size: "S", cols: 3, rows: 2 }], "desktop");
    expect(g[0].h).toBe(6);
  });
  it("stacks the phone layout in the same order", () => {
    const g = fromLegacy(
      [
        { widget: "mail", size: "L", cols: 12, rows: 1 },
        { widget: "news", size: "XL", cols: 12, rows: 1 },
      ],
      "phone",
    );
    expect(g.map((e) => [e.widget, e.x, e.w])).toEqual([
      ["mail", 0, 12],
      ["news", 0, 12],
    ]);
    expect(g[1].y).toBe(g[0].h);
  });
});

describe("compact", () => {
  it("pulls widgets up into empty space", () => {
    const l = compact([
      { widget: "a", x: 0, y: 5, w: 4, h: 3 },
      { widget: "b", x: 0, y: 12, w: 4, h: 3 },
    ]);
    expect(l.map((e) => e.y)).toEqual([0, 3]);
  });
  it("keeps a pinned widget where it is", () => {
    const l = compact(
      [
        { widget: "a", x: 0, y: 5, w: 4, h: 3 },
        { widget: "b", x: 0, y: 0, w: 4, h: 3 },
      ],
      "a",
    );
    expect(at(l, "a").y).toBe(5);
    expect(at(l, "b").y).toBe(0);
  });
});

describe("move", () => {
  it("swaps with a neighbour when dropped on it sideways", () => {
    const l = moveTo(DEFAULT_DESKTOP, "reading", 9, 7);
    expect(at(l, "reading")).toMatchObject({ x: 9, y: 7 });
    expect(at(l, "reminders")).toMatchObject({ x: 6, y: 7 });
    valid(l);
  });
  it("moving a row up swaps the rows", () => {
    const l = moveTo(DEFAULT_DESKTOP, "mail", 0, 0);
    expect(at(l, "mail").y).toBe(0);
    expect(at(l, "news").y).toBeGreaterThan(0);
    valid(l);
  });
  it("dropped far below lands right under the others (gravity)", () => {
    const l = moveTo(DEFAULT_DESKTOP, "news", 0, 40);
    expect(at(l, "news").y).toBeLessThanOrEqual(bottom(l) - at(l, "news").h);
    expect(at(l, "news").y).toBeLessThan(40);
    valid(l);
  });
  it("clamps to the grid", () => {
    const l = moveTo(DEFAULT_DESKTOP, "reading", 20, -5);
    expect(at(l, "reading").x).toBe(GRID_COLS - 3);
    valid(l);
  });
  it("the drag preview pins the dragged widget under the pointer", () => {
    const l = dragPreview(DEFAULT_DESKTOP, "news", 0, 9);
    expect(at(l, "news")).toMatchObject({ x: 0, y: 9 });
    for (const a of l) for (const b of l) expect(collides(a, b)).toBe(false);
  });
  it("keeps the array order (stable keys)", () => {
    const l = moveTo(DEFAULT_DESKTOP, "analytics", 0, 0);
    expect(l.map((e) => e.widget)).toEqual(DEFAULT_DESKTOP.map((e) => e.widget));
  });
  it("rejects unknown widgets", () => {
    expect(() => moveTo(DEFAULT_DESKTOP, "ghost", 0, 0)).toThrow(/not on the dashboard/);
  });
});

describe("resize", () => {
  it("grows and pushes what it covers down", () => {
    const l = resizeTo(DEFAULT_DESKTOP, "calendar", 12, 5);
    expect(at(l, "calendar")).toMatchObject({ x: 0, w: 12 });
    expect(at(l, "reading").y).toBeGreaterThanOrEqual(at(l, "calendar").y + 5);
    valid(l);
  });
  it("shrinking lets the widgets below move up", () => {
    const l = resizeTo(DEFAULT_DESKTOP, "news", 7, 3);
    expect(at(l, "news").h).toBe(3);
    valid(l);
  });
  it("respects the minimum width and the height limits", () => {
    const l = resizeTo(DEFAULT_DESKTOP, "news", 1, 1, minWFor(meta("news").sizes));
    expect(at(l, "news")).toMatchObject({ w: 4, h: 3 });
    expect(at(resizeTo(DEFAULT_DESKTOP, "news", 7, 99), "news").h).toBe(12);
  });
  it("stays inside the grid when widened at the right edge", () => {
    const l = resizeTo(DEFAULT_DESKTOP, "reminders", 6, 5);
    expect(at(l, "reminders").x + at(l, "reminders").w).toBeLessThanOrEqual(GRID_COLS);
    valid(l);
  });
});

describe("keyboard nudge", () => {
  it("left/right move by one column into the next distinct layout", () => {
    const l = nudge(DEFAULT_DESKTOP, "reading", 1, 0);
    expect(at(l, "reading").x).toBeGreaterThan(6);
    valid(l);
  });
  it("down walks past the neighbour below", () => {
    const l = nudge(DEFAULT_DESKTOP, "news", 0, 1);
    expect(at(l, "news").y).toBeGreaterThan(0);
    valid(l);
  });
  it("does nothing at the edge", () => {
    expect(nudge(DEFAULT_DESKTOP, "news", -1, 0)).toBe(DEFAULT_DESKTOP);
  });
  it("trades places with the neighbour instead of pushing it a row down (QA SHELL-5)", () => {
    const l = nudge(DEFAULT_DESKTOP, "reading", 1, 0);
    expect(at(l, "reading")).toMatchObject({ x: 9, y: 7 });
    expect(at(l, "reminders")).toMatchObject({ x: 6, y: 7 });
    for (const id of ["news", "projects", "calendar", "mail", "notes", "analytics"])
      expect(at(l, id)).toEqual(at(DEFAULT_DESKTOP, id));
  });
  it("always moves the focused widget itself, never only a neighbour (QA SHELL-4)", () => {
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const;
    for (const w of DEFAULT_DESKTOP)
      for (const [dx, dy] of dirs) {
        const l = nudge(DEFAULT_DESKTOP, w.widget, dx, dy);
        if (l === DEFAULT_DESKTOP) continue;
        const n = at(l, w.widget);
        if (dx > 0) expect(n.x).toBeGreaterThan(w.x);
        if (dx < 0) expect(n.x).toBeLessThan(w.x);
        if (dy > 0) expect(n.y).toBeGreaterThan(w.y);
        if (dy < 0) expect(n.y).toBeLessThan(w.y);
        valid(l);
      }
  });
});

describe("add / remove", () => {
  const without = (id: string) => removeItem(DEFAULT_DESKTOP, id);
  it("adds into the first free spot", () => {
    const l = addItem(without("reading"), meta("reading"));
    expect(at(l, "reading")).toMatchObject({ x: 6, y: 7, w: 3 });
    valid(l);
  });
  it("adds at a given cell and makes room", () => {
    const l = addItem(without("mail"), meta("mail"), { x: 0, y: 0, w: 12, h: 4 });
    expect(at(l, "mail")).toMatchObject({ x: 0, y: 0, w: 12 });
    valid(l);
  });
  it("never adds a widget twice", () => {
    expect(() => addItem(DEFAULT_DESKTOP, meta("news"))).toThrow(/already/);
  });
  it("removing compacts the rest", () => {
    const l = without("news");
    expect(at(l, "projects").y).toBe(0);
    valid(l);
  });
  it("firstFit falls back to below everything", () => {
    expect(firstFit(DEFAULT_DESKTOP, 12, 3)).toEqual({ x: 0, y: bottom(DEFAULT_DESKTOP) });
  });
});

describe("phone (one column)", () => {
  it("stacks in reading order, full width", () => {
    const s = stack(DEFAULT_DESKTOP);
    expect(s.every((e) => e.x === 0 && e.w === 12)).toBe(true);
    expect(s.map((e) => e.widget)).toEqual(DEFAULT_DESKTOP.map((e) => e.widget));
  });
  it("moveIndex reorders", () => {
    const p = defaultLayout("phone");
    const m = moveIndex(p, "news", 2);
    expect(
      stack(m)
        .map((e) => e.widget)
        .slice(0, 3),
    ).toEqual(["projects", "calendar", "news"]);
  });
});

describe("sanitize", () => {
  it("drops unknown widgets and duplicates, clamps, resolves overlaps", () => {
    const s = sanitize(
      [
        { widget: "ghost", x: 0, y: 0, w: 3, h: 3 },
        { widget: "news", x: 10, y: 0, w: 2, h: 99 },
        { widget: "reading", x: 0, y: 0, w: 4, h: 4 },
        { widget: "reading", x: 4, y: 0, w: 4, h: 4 },
        { widget: "mail", x: 0, y: 0, w: 4, h: Number.NaN },
      ],
      W,
      "desktop",
    );
    expect(s.map((e) => e.widget)).toEqual(["news", "reading", "mail"]);
    expect(at(s, "news")).toMatchObject({ w: 4, h: 12, x: 8 });
    valid(s);
  });
  it("phone layouts become a full-width stack", () => {
    const s = sanitize([{ widget: "news", x: 3, y: 4, w: 5, h: 5 }], W, "phone");
    expect(s[0]).toMatchObject({ x: 0, y: 0, w: 12 });
  });
});

describe("convertRows (stored rows after migration 0003)", () => {
  const row = (widget: string, size: string, cols: number, rows = 1, rect?: [number, number, number, number]) => ({
    widget,
    size,
    cols,
    rows,
    x: rect?.[0] ?? null,
    y: rect?.[1] ?? null,
    w: rect?.[2] ?? null,
    h: rect?.[3] ?? null,
  });
  it("converts old rows exactly like fromLegacy", () => {
    const rows = DEFAULT_LEGACY.map((e) => row(e.widget, e.size, e.cols, e.rows));
    expect(convertRows(rows, "desktop")).toEqual(DEFAULT_DESKTOP);
  });
  it("keeps converted rows and puts rows an older build added below them", () => {
    const g = convertRows(
      [row("news", "XL", 7, 1, [0, 0, 12, 5]), row("mail", "L", 6), row("notes", "S", 3)],
      "desktop",
    );
    expect(g).toEqual([
      { widget: "news", x: 0, y: 0, w: 12, h: 5 },
      { widget: "mail", x: 0, y: 5, w: 6, h: 6 },
      { widget: "notes", x: 6, y: 5, w: 6, h: 6 },
    ]);
    valid(g);
  });
  it("treats an unknown stored size as M", () => {
    expect(convertRows([row("mail", "huge", 0)], "desktop")[0].w).toBe(12);
  });
});

describe("making room", () => {
  it("a widget in the way slides into free space in its row instead of leaving a hole", () => {
    // Mail grows from 5 to 6 columns: Notes (x 5, w 3) slides right to x 6 next to it, Analytics
    // (x 8, w 4) is in the way of that, so Notes only slides if there is real room.
    const l: GridItem[] = [
      { widget: "mail", x: 0, y: 0, w: 5, h: 6 },
      { widget: "notes", x: 5, y: 0, w: 3, h: 6 },
    ];
    const r = resizeTo(l, "mail", 6, 6);
    expect(at(r, "notes")).toMatchObject({ x: 6, y: 0 });
    valid(r);
    const full = resizeTo(DEFAULT_DESKTOP, "mail", 6, 7);
    expect(at(full, "notes").y).toBeGreaterThan(at(full, "mail").y);
    valid(full);
  });
});
