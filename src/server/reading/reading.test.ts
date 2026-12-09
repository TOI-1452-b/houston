import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/settings", () => ({ getSetting: async (_k: string, f: unknown) => f }));

import { addDays, berlinDate, daysBetween } from "./time";
import { autoCoverSpec, SHAPES } from "./cover-spec";
import { computeGoal, percentOf } from "./books";
import { normalizePdfUrl, titleFromFileName } from "./upload";

describe("time (Europe/Berlin)", () => {
  it("uses the Berlin calendar day", () => {
    // 23:30 UTC on Dec 31 is already Jan 1 in Berlin.
    expect(berlinDate(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(berlinDate(new Date("2026-07-01T21:59:00Z"))).toBe("2026-07-01");
  });
  it("does calendar arithmetic across DST and years", () => {
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-03-01", "2026-04-01")).toBe(31);
  });
});

describe("computeGoal", () => {
  const base = { pagesPerPeriod: null, period: null };
  it("finish-by date: pages per day needed and ahead/behind against a linear plan", () => {
    // Started Dec 1 on page 1, 300 pages, finish Dec 30 (30 days) -> ~10 pages/day.
    const g = { ...base, finishBy: "2026-12-30", startedOn: "2026-12-01", startPage: 1 };
    const onPlan = computeGoal(g, 100, 300, "2026-12-11"); // expected 1 + 299*10/30 = ~100.7
    expect(onPlan.mode).toBe("date");
    expect(onPlan.delta).toBe(-1);
    const ahead = computeGoal(g, 150, 300, "2026-12-11");
    expect(ahead.label).toBe("+49 pages ahead");
    expect(ahead.neededPerDay).toBe(7.5); // 150 left / 20 days
    const behind = computeGoal(g, 50, 300, "2026-12-11");
    expect(behind.label).toMatch(/pages behind$/);
  });
  it("pages per week", () => {
    const g = { finishBy: null, pagesPerPeriod: 70, period: "week", startedOn: "2026-12-01", startPage: 10 };
    const s = computeGoal(g, 80, 400, "2026-12-08"); // 7 days * 10 = 70 -> page 80 expected
    expect(s.neededPerDay).toBe(10);
    expect(s.label).toBe("on track");
  });
  it("without a start date the goal starts today and is on track", () => {
    const g = { ...base, finishBy: "2026-12-31", startedOn: null, startPage: null };
    expect(computeGoal(g, 142, 380, "2026-12-08").delta).toBe(0);
  });
  it("finished book", () => {
    const g = { ...base, finishBy: "2026-12-31", startedOn: "2026-12-01", startPage: 1 };
    expect(computeGoal(g, 380, 380, "2026-12-08").label).toBe("finished");
  });
  it("a book marked finished is finished even when reopened at page 1", () => {
    const g = { ...base, finishBy: "2026-12-31", startedOn: "2026-12-01", startPage: 1 };
    const s = computeGoal(g, 1, 2, "2026-12-08", true);
    expect(s).toMatchObject({ status: "finished", label: "finished", neededPerDay: 0, delta: 0 });
    expect(computeGoal(g, 1, 2, "2026-12-08").status).not.toBe("finished");
    // One page left over three weeks is still more than "0 pages a day".
    expect(computeGoal(g, 1, 2, "2026-12-08").neededPerDay).toBe(0.1);
  });
});

describe("percentOf", () => {
  it("rounds and clamps", () => {
    expect(percentOf(142, 380, false)).toBe(37);
    expect(percentOf(1, null, false)).toBe(0);
    expect(percentOf(5, 10, true)).toBe(100);
  });
});

describe("upload helpers", () => {
  it("normalizes arXiv links to the PDF", () => {
    expect(normalizePdfUrl("https://arxiv.org/abs/2409.15340")).toBe("https://arxiv.org/pdf/2409.15340");
    expect(normalizePdfUrl("https://arxiv.org/abs/2409.15340v1")).toBe("https://arxiv.org/pdf/2409.15340v1");
    expect(normalizePdfUrl("https://arxiv.org/pdf/2409.15340.pdf")).toBe("https://arxiv.org/pdf/2409.15340");
    expect(normalizePdfUrl("https://example.com/a.pdf")).toBe("https://example.com/a.pdf");
    expect(() => normalizePdfUrl("file:///etc/passwd")).toThrow();
  });
  it("derives a title from the file name", () => {
    expect(titleFromFileName("Some_Book  Title.PDF")).toBe("Some Book Title");
    expect(titleFromFileName(".pdf")).toBe("Untitled");
  });
});

describe("generated cover", () => {
  it("is deterministic and varies with the variant", () => {
    const a = autoCoverSpec("Deep Work", "Cal Newport");
    expect(autoCoverSpec("Deep Work", "Cal Newport")).toEqual(a);
    expect(SHAPES).toContain(a.shape);
    expect(a.bg).toMatch(/^#[0-9A-F]{6}$/i);
    const variants = new Set([1, 2, 3, 4, 5, 6].map((v) => JSON.stringify(autoCoverSpec("Deep Work", "Cal Newport", v))));
    expect(variants.size).toBeGreaterThan(1);
  });
});
