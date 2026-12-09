import { describe, expect, it } from "vitest";
import {
  DEFAULT_DESKTOP,
  addEntry,
  defaultLayout,
  moveEntry,
  packRows,
  removeEntry,
  resizeEntry,
  sanitize,
  urgentLine,
  attentionSentence,
  type AttentionItem,
  type WidgetMeta,
} from "./layout-model";

const W: WidgetMeta[] = [
  { id: "news", sizes: ["M", "L", "XL"] },
  { id: "projects", sizes: ["S", "M", "L"] },
  { id: "calendar", sizes: ["S", "M", "L", "XL"], heights: [1, 2] },
  { id: "mail", sizes: ["S", "M", "L"] },
  { id: "reading", sizes: ["S", "M"] },
  { id: "assistant", sizes: ["S", "M"] },
  { id: "notes", sizes: ["S", "M", "L"] },
  { id: "reminders", sizes: ["S", "M", "L"] },
  { id: "analytics", sizes: ["M", "L", "XL"] },
];

const rowsOf = (p: ReturnType<typeof packRows>) => {
  const rows: string[][] = [];
  for (const e of p) (rows[e.rowIndex] ??= []).push(e.widget);
  return rows;
};

describe("packRows", () => {
  it("packs the default layout into the three rows of the design, each 12 wide", () => {
    const p = packRows(DEFAULT_DESKTOP);
    expect(rowsOf(p)).toEqual([
      ["news", "projects"],
      ["calendar", "reading", "assistant", "reminders"],
      ["mail", "notes", "analytics"],
    ]);
    for (let r = 0; r < 3; r++) expect(p.filter((e) => e.rowIndex === r).reduce((s, e) => s + e.span, 0)).toBe(12);
  });

  it("fills leftover columns with the last widget so no gaps remain", () => {
    const p = packRows([
      { widget: "a", size: "L", cols: 6, rows: 1 },
      { widget: "b", size: "M", cols: 4, rows: 1 },
      { widget: "c", size: "L", cols: 6, rows: 1 },
    ]);
    expect(p.map((e) => e.span)).toEqual([6, 6, 12]);
  });

  it("gives every widget in a row the tallest height of the row", () => {
    const p = packRows([
      { widget: "a", size: "L", cols: 6, rows: 2 },
      { widget: "b", size: "L", cols: 6, rows: 1 },
    ]);
    expect(p.map((e) => e.rowHeight)).toEqual([2, 2]);
  });
});

describe("layout ops", () => {
  const base = defaultLayout("desktop");

  it("adds after a widget at the default size", () => {
    const without = removeEntry(base, "mail");
    const next = addEntry(without, W, "desktop", { widget: "mail", after: "calendar", size: "L" });
    expect(next[next.findIndex((e) => e.widget === "calendar") + 1]).toEqual({
      widget: "mail",
      size: "L",
      cols: 6,
      rows: 1,
    });
  });

  it("rejects duplicates and unsupported sizes", () => {
    expect(() => addEntry(base, W, "desktop", { widget: "mail" })).toThrow(/already/);
    expect(() => resizeEntry(base, W, "desktop", "reading", "XL")).toThrow(/supports sizes/);
    expect(() => addEntry(base, W, "desktop", { widget: "nope" })).toThrow(/Unknown/);
  });

  it("resizes with the column count of the size, full width on phone", () => {
    expect(resizeEntry(base, W, "desktop", "mail", "M").find((e) => e.widget === "mail")?.cols).toBe(4);
    expect(resizeEntry(defaultLayout("phone"), W, "phone", "mail", "S").find((e) => e.widget === "mail")?.cols).toBe(
      12,
    );
    expect(resizeEntry(base, W, "desktop", "calendar", "L", 2).find((e) => e.widget === "calendar")?.rows).toBe(2);
    expect(() => resizeEntry(base, W, "desktop", "mail", "L", 2)).toThrow(/heights/);
  });

  it("moves by index and relative to another widget", () => {
    expect(moveEntry(base, "analytics", { index: 0 })[0].widget).toBe("analytics");
    const m = moveEntry(base, "news", { after: "mail" });
    expect(m.findIndex((e) => e.widget === "news")).toBe(m.findIndex((e) => e.widget === "mail") + 1);
  });

  it("sanitizes unknown widgets, duplicates and bad sizes", () => {
    const s = sanitize(
      [
        { widget: "ghost", size: "S", cols: 3, rows: 1 },
        { widget: "reading", size: "XL", cols: 8, rows: 2 },
        { widget: "reading", size: "S", cols: 3, rows: 1 },
      ],
      W,
      "desktop",
    );
    expect(s).toEqual([{ widget: "reading", size: "S", cols: 3, rows: 1 }]);
  });
});

describe("urgentLine", () => {
  it("words the urgent count", () => {
    expect(urgentLine(0)).toBe("Nothing needs you right now.");
    expect(urgentLine(1)).toBe("One thing needs you.");
    expect(urgentLine(3)).toBe("Three things need you.");
    expect(urgentLine(14)).toBe("14 things need you.");
  });
});

describe("attentionSentence", () => {
  const it3: AttentionItem[] = [
    { key: "news", n: 2, one: "urgent news item", many: "urgent news items", href: "/news" },
    { key: "projects", n: 1, one: "project at risk", many: "projects at risk", href: "/projects" },
    { key: "mail", n: 0, one: "unanswered email", many: "unanswered emails", href: "/mail" },
    { key: "reminders", n: 1, one: "overdue reminder", many: "overdue reminders", href: "/reminders" },
  ];
  it("names every non-zero thing with its count", () => {
    expect(attentionSentence(it3)).toBe("2 urgent news items, 1 project at risk and 1 overdue reminder need you.");
  });
  it("uses the singular for exactly one thing", () => {
    expect(attentionSentence([{ ...it3[1] }])).toBe("1 project at risk needs you.");
    expect(attentionSentence([{ ...it3[0] }])).toBe("2 urgent news items need you.");
  });
  it("says nothing needs you when all are zero", () => {
    expect(attentionSentence(it3.map((i) => ({ ...i, n: 0 })))).toBe("Nothing needs you right now.");
  });
});
