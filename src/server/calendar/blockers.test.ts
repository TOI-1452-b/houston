import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));

const { isMirrorable, BLOCKER_NOTES } = await import("./blockers");

const WH = { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 18 * 60 };
const TZ = "Europe/Berlin";
const RULE = { skipAllDay: true, workHoursOnly: false };

// Tue 8 Dec 2026, 10:00 Berlin = 09:00 UTC.
const base = {
  busyBlockerOf: null,
  notes: null,
  status: "confirmed",
  myResponse: null,
  allDay: false,
  startsAt: new Date("2026-12-08T09:00:00Z"),
  timeZone: TZ,
  masterId: null,
} as Parameters<typeof isMirrorable>[0];

describe("busy blockers: which source events are mirrored", () => {
  it("mirrors a normal event", () => {
    expect(isMirrorable(base, RULE, WH, TZ)).toBe(true);
  });

  it("never mirrors a blocker again (no loops), even if only the notes marker survived a provider round trip", () => {
    expect(isMirrorable({ ...base, busyBlockerOf: 42 }, RULE, WH, TZ)).toBe(false);
    expect(isMirrorable({ ...base, notes: BLOCKER_NOTES }, RULE, WH, TZ)).toBe(false);
  });

  it("skips cancelled, declined and exception instances", () => {
    expect(isMirrorable({ ...base, status: "cancelled" }, RULE, WH, TZ)).toBe(false);
    expect(isMirrorable({ ...base, myResponse: "declined" }, RULE, WH, TZ)).toBe(false);
    expect(isMirrorable({ ...base, masterId: 7 }, RULE, WH, TZ)).toBe(false);
  });

  it("'Skip all-day' drops all-day events only when on", () => {
    expect(isMirrorable({ ...base, allDay: true }, RULE, WH, TZ)).toBe(false);
    expect(isMirrorable({ ...base, allDay: true }, { ...RULE, skipAllDay: false }, WH, TZ)).toBe(true);
  });

  it("'Only during work hours' uses the user's time zone and work days", () => {
    const rule = { skipAllDay: true, workHoursOnly: true };
    expect(isMirrorable(base, rule, WH, TZ)).toBe(true);
    // 19:00 Berlin
    expect(isMirrorable({ ...base, startsAt: new Date("2026-12-08T18:00:00Z") }, rule, WH, TZ)).toBe(false);
    // Saturday 12 Dec 10:00 Berlin
    expect(isMirrorable({ ...base, startsAt: new Date("2026-12-12T09:00:00Z") }, rule, WH, TZ)).toBe(false);
    // 08:30 Berlin in summer (UTC+2) = 06:30 UTC → outside; 09:30 Berlin = 07:30 UTC → inside
    expect(isMirrorable({ ...base, startsAt: new Date("2026-07-07T06:30:00Z") }, rule, WH, TZ)).toBe(false);
    expect(isMirrorable({ ...base, startsAt: new Date("2026-07-07T07:30:00Z") }, rule, WH, TZ)).toBe(true);
  });
});
