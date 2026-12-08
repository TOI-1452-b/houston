import { describe, expect, it } from "vitest";
import {
  formatAssistant,
  formatCalendar,
  formatLines,
  formatNews,
  formatNotes,
  formatProjects,
  formatReading,
  formatReminders,
  renderSnapshot,
  type Ctx,
} from "./snapshot-core";

const ctx: Ctx = { tz: "Europe/Berlin", now: new Date("2026-12-08T13:31:00Z"), lang: "en" };
const long = "x".repeat(500);

describe("snapshot per category (only titles, times, names)", () => {
  it("news: urgent items with score and reason, clipped", () => {
    const s = formatNews({ threshold: 80, urgent: [{ title: `CVE in Postgres ${long}`, score: 92, reason: "affects my stack", category: "tech" }] });
    expect(s.lines[0]).toMatch(/^CVE in Postgres x+… \(score 92, tech; why: affects my stack\)$/);
    expect(s.lines[0].length).toBeLessThan(200);
    expect(formatNews({ threshold: 85, urgent: [] }).lines).toEqual(["No news above the urgency threshold (85)."]);
  });

  it("projects: overdue, due today and at-risk with local times", () => {
    const s = formatProjects(
      {
        overdue: [{ title: "Send NDA", project: "Atlas", dueAt: new Date("2026-12-07T09:00:00Z"), dueHasTime: true, priority: "high" }],
        dueToday: [{ title: "Data room", project: null, dueAt: new Date("2026-12-08T16:00:00Z"), dueHasTime: true, priority: "medium" }],
        atRisk: ["Atlas"],
      },
      ctx,
    );
    expect(s.lines[0]).toBe("Overdue (1): Send NDA [Atlas], due Mon 10:00, high priority");
    expect(s.lines[1]).toBe("Due today (1): Data room, due Tue 17:00");
    expect(s.lines[2]).toBe("Projects at risk: Atlas");
  });

  it("reading: progress vs. goal", () => {
    const s = formatReading({
      book: { title: "Deep Work", author: "Cal Newport", page: 142, pages: 300 },
      goal: { finishBy: "2026-12-18", pagesPerPeriod: null, period: null },
      pagesToday: 12,
      todayKey: "2026-12-08",
    });
    expect(s.lines).toEqual([
      'Reading "Deep Work" by Cal Newport: page 142 of 300 (47%).',
      "Goal: finish by 2026-12-18; 158 pages left, about 16 pages per day.",
      "Pages read today: 12.",
    ]);
    expect(formatReading({ book: null, goal: null, pagesToday: 0, todayKey: "2026-12-08" }).lines).toEqual(["No book pinned."]);
  });

  it("assistant: call count and tools", () => {
    expect(formatAssistant({ callsToday: 3, tools: ["get_overview", "add_task"] }).lines[0]).toBe("3 MCP calls today; tools used: get_overview, add_task.");
    expect(formatAssistant({ callsToday: 0, tools: [] }).lines[0]).toBe("No MCP calls today.");
  });

  it("module providers (calendar, mail, reminders, notes): lines are capped and clipped", () => {
    const s = formatLines("mail", "Mail", Array.from({ length: 20 }, (_, i) => `Jonas waiting ${i} ${long}`));
    expect(s.lines).toHaveLength(10);
    expect(s.lines.every((l) => l.length <= 200)).toBe(true);
  });

  it("calendar: next 3 events with local times and today's free slots, no notes or attendees", () => {
    const ev = (h: number, title: string) => ({
      title,
      start: new Date(`2026-12-08T${String(h).padStart(2, "0")}:00:00Z`),
      end: new Date(`2026-12-08T${String(h + 1).padStart(2, "0")}:00:00Z`),
      allDay: false,
      location: h === 14 ? "Office" : null,
    });
    const s = formatCalendar({ next: [ev(14, "Investor call"), ev(15, "1:1"), ev(16, "Gym"), ev(17, "Dinner")], freeToday: [{ start: new Date("2026-12-08T17:00:00Z"), end: new Date("2026-12-08T18:00:00Z") }] }, ctx);
    expect(s.category).toBe("calendar");
    expect(s.lines).toHaveLength(4);
    expect(s.lines[0]).toBe("Investor call: Tue 15:00–16:00 at Office");
    expect(s.lines[3]).toBe("Free today: 18:00–19:00.");
    expect(formatCalendar({ next: [], freeToday: [] }, ctx).lines).toEqual(["No upcoming events.", "No free slot of 30 min or more left today."]);
  });

  it("reminders: overdue and later today, titles and times only", () => {
    const s = formatReminders({ overdue: [{ title: "Pay invoice", dueAt: new Date("2026-12-08T08:00:00Z") }], dueToday: [] }, ctx);
    expect(s.lines).toEqual(["Overdue (1): Pay invoice (Tue 09:00)", "Nothing else due today."]);
  });

  it("notes: only titles, never bodies", () => {
    const s = formatNotes({ pinned: ["Ideas"], recent: [`Board prep ${long}`], editedToday: 2 });
    expect(s.lines[0]).toBe("Pinned notes: Ideas.");
    expect(s.lines[1].length).toBeLessThan(90);
    expect(s.lines[2]).toBe("2 notes edited today.");
  });

  it("renders sections as compact text", () => {
    expect(renderSnapshot([])).toBe("No categories are enabled.");
    expect(renderSnapshot([formatAssistant({ callsToday: 0, tools: [] })])).toBe("## Claude via MCP today\n- No MCP calls today.");
  });
});
