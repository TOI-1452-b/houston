import { describe, expect, it } from "vitest";
import {
  addDays,
  autoStatus,
  behindDays,
  dayInTz,
  dayRange,
  dueInfo,
  milestoneState,
  milestoneLateDays,
  nextMilestone,
  parseCode,
  parseDay,
  parseDue,
  projectProgress,
  reorder,
  statusTimestamps,
  weekRange,
  weeklyDonePct,
  zonedInstant,
} from "./rules";

const ms = (startDate: string | null, targetDate: string | null, done = false, position = 0) => ({
  startDate,
  targetDate,
  completedAt: done ? new Date("2026-11-24T10:00:00Z") : null,
  position,
});

describe("projectProgress", () => {
  it("is done milestones / all milestones", () => {
    expect(projectProgress([ms(null, null, true), ms(null, null, true), ms(null, null), ms(null, null), ms(null, null)], null)).toBe(40);
  });
  it("rounds to whole percent", () => {
    expect(projectProgress([ms(null, null, true), ms(null, null), ms(null, null)], null)).toBe(33);
  });
  it("uses the manual override when set, clamped", () => {
    expect(projectProgress([ms(null, null, true)], 55)).toBe(55);
    expect(projectProgress([], 140)).toBe(100);
  });
  it("is null without milestones and override", () => {
    expect(projectProgress([], null)).toBeNull();
  });
});

describe("behindDays", () => {
  const today = "2026-12-08";
  it("counts days since the earliest open milestone's target date", () => {
    expect(behindDays([ms(null, "2026-11-10", true), ms(null, "2026-12-06"), ms(null, "2026-12-17")], today)).toBe(2);
  });
  it("ignores done milestones even if their target passed", () => {
    expect(behindDays([ms(null, "2026-11-10", true), ms(null, "2026-12-17")], today)).toBe(0);
  });
  it("is 0 when the earliest open target is today or later", () => {
    expect(behindDays([ms(null, today)], today)).toBe(0);
    expect(behindDays([ms(null, null)], today)).toBe(0);
    expect(behindDays([], today)).toBe(0);
  });
});

describe("autoStatus (at-risk rule)", () => {
  it("switches to at_risk when behind and remembers the old status", () => {
    expect(autoStatus({ status: "building", statusManual: false, statusBeforeRisk: null, behind: 2 })).toEqual({
      status: "at_risk",
      statusBeforeRisk: "building",
    });
  });
  it("leaves a manually set status alone", () => {
    expect(autoStatus({ status: "building", statusManual: true, statusBeforeRisk: null, behind: 5 })).toBeNull();
  });
  it("restores the previous status when back on plan", () => {
    expect(autoStatus({ status: "at_risk", statusManual: false, statusBeforeRisk: "planning", behind: 0 })).toEqual({
      status: "planning",
      statusBeforeRisk: null,
    });
    expect(autoStatus({ status: "at_risk", statusManual: false, statusBeforeRisk: null, behind: 0 })?.status).toBe("building");
  });
  it("does nothing when already right or done", () => {
    expect(autoStatus({ status: "at_risk", statusManual: false, statusBeforeRisk: "building", behind: 3 })).toBeNull();
    expect(autoStatus({ status: "building", statusManual: false, statusBeforeRisk: null, behind: 0 })).toBeNull();
    expect(autoStatus({ status: "done", statusManual: false, statusBeforeRisk: null, behind: 3 })).toBeNull();
  });
});

describe("milestoneState", () => {
  const today = "2026-12-08";
  it("done / late / in progress / planned", () => {
    expect(milestoneState(ms("2026-11-01", "2026-11-10", true), today)).toBe("done");
    expect(milestoneState(ms("2026-11-25", "2026-12-06"), today)).toBe("late");
    expect(milestoneLateDays(ms("2026-11-25", "2026-12-06"), today)).toBe(2);
    expect(milestoneState(ms("2026-12-01", "2026-12-17"), today)).toBe("in_progress");
    expect(milestoneState(ms("2026-12-09", "2026-12-17"), today)).toBe("planned");
    expect(milestoneState(ms(null, null), today)).toBe("planned");
  });
  it("target today is not late yet", () => {
    expect(milestoneState(ms(null, today), today)).toBe("planned");
  });
  it("nextMilestone picks the earliest open target", () => {
    const list = [
      { ...ms(null, "2026-12-20"), id: 1 },
      { ...ms(null, "2026-12-01", true), id: 2 },
      { ...ms(null, "2026-12-10"), id: 3 },
    ];
    expect(nextMilestone(list)?.id).toBe(3);
  });
});

describe("statusTimestamps", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  const earlier = new Date("2026-12-01T10:00:00Z");
  it("sets started_at only the first time a task enters In progress", () => {
    expect(statusTimestamps("todo", "in_progress", { startedAt: null, completedAt: null }, now).startedAt).toEqual(now);
    expect(statusTimestamps("todo", "in_progress", { startedAt: earlier, completedAt: null }, now).startedAt).toEqual(earlier);
  });
  it("sets completed_at on Done and clears it when leaving Done", () => {
    expect(statusTimestamps("todo", "done", { startedAt: null, completedAt: null }, now).completedAt).toEqual(now);
    expect(statusTimestamps("done", "todo", { startedAt: null, completedAt: earlier }, now).completedAt).toBeNull();
    expect(statusTimestamps("done", "done", { startedAt: null, completedAt: earlier }, now).completedAt).toEqual(earlier);
  });
});

describe("time zone helpers (Europe/Berlin)", () => {
  it("day boundaries follow Berlin, not UTC", () => {
    // 23:30 UTC on Dec 8 is already Dec 9 in Berlin (UTC+1).
    expect(dayInTz(new Date("2026-12-08T23:30:00Z"), "Europe/Berlin")).toBe("2026-12-09");
    const [s, e] = dayRange("2026-12-08", "Europe/Berlin");
    expect(s.toISOString()).toBe("2026-12-07T23:00:00.000Z");
    expect(e.toISOString()).toBe("2026-12-08T23:00:00.000Z");
  });
  it("handles summer time", () => {
    expect(zonedInstant("2026-07-01", "18:00", "Europe/Berlin").toISOString()).toBe("2026-07-01T16:00:00.000Z");
  });
  it("weekRange is Monday..Sunday", () => {
    expect(weekRange("2026-12-08")).toEqual(["2026-12-07", "2026-12-13"]);
    expect(weekRange("2026-12-13")).toEqual(["2026-12-07", "2026-12-13"]);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("parsing", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  it("parses due dates in the user's time zone", () => {
    expect(parseDue("2026-12-09 18:00", "Europe/Berlin")).toEqual({ dueAt: new Date("2026-12-09T17:00:00Z"), dueHasTime: true });
    expect(parseDue("2026-12-09", "Europe/Berlin")).toEqual({ dueAt: new Date("2026-12-08T23:00:00Z"), dueHasTime: false });
    expect(parseDue("tomorrow 09:30", "Europe/Berlin", now).dueAt?.toISOString()).toBe("2026-12-09T08:30:00.000Z");
    expect(parseDue("", "Europe/Berlin")).toEqual({ dueAt: null, dueHasTime: false });
    expect(() => parseDue("next week")).toThrow();
  });
  it("parses days and codes", () => {
    expect(parseDay("2026-12-09")).toBe("2026-12-09");
    expect(parseDay(null)).toBeNull();
    expect(() => parseDay("09.12.2026")).toThrow();
    expect(parseCode("TASK-07", "TASK")).toBe(7);
    expect(parseCode("ms 3", "MS")).toBe(3);
    expect(parseCode("Approval flow", "MS")).toBeNull();
  });
});

describe("dueInfo", () => {
  const now = new Date("2026-12-08T17:00:00Z"); // 18:00 Berlin
  const base = { status: "todo" as const, completedAt: null };
  it("marks overdue with hours, today, and future dates", () => {
    expect(dueInfo({ ...base, dueAt: new Date("2026-12-08T08:00:00Z"), dueHasTime: true }, now).label).toBe("overdue 9 h");
    expect(dueInfo({ ...base, dueAt: new Date("2026-12-08T20:00:00Z"), dueHasTime: true }, now)).toMatchObject({ kind: "today" });
    expect(dueInfo({ ...base, dueAt: parseDue("2026-12-08").dueAt, dueHasTime: false }, now).kind).toBe("today");
    expect(dueInfo({ ...base, dueAt: parseDue("2026-12-06").dueAt, dueHasTime: false }, now).label).toBe("overdue 2 d");
    expect(dueInfo({ ...base, dueAt: parseDue("2026-12-15").dueAt, dueHasTime: false }, now).label).toBe("15.12.");
  });
});

describe("reorder & weekly %", () => {
  it("moves an id to a clamped position", () => {
    expect(reorder([1, 2, 3, 4], 4, 0)).toEqual([4, 1, 2, 3]);
    expect(reorder([1, 2, 3], 1, 99)).toEqual([2, 3, 1]);
    expect(reorder([1, 2], 9, 1)).toEqual([1, 9, 2]);
  });
  it("weekly done %", () => {
    expect(weeklyDonePct(5, 3)).toBe(63);
    expect(weeklyDonePct(0, 0)).toBeNull();
  });
});
