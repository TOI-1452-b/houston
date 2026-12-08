import { describe, expect, it } from "vitest";
import { detectConflicts, findFreeSlots, freeMinutes, mergeDuplicates, pickTargetCalendar, type Occurrence } from "./pure";
import { zonedToUtc } from "./time";

const TZ = "Europe/Berlin";
let n = 0;
function occ(p: Partial<Occurrence> & { start: string; end: string; calendarId: number }): Occurrence {
  n++;
  return {
    key: `${n}:${p.start}`,
    eventId: n,
    title: "Meeting",
    allDay: false,
    status: "confirmed",
    location: null,
    videoLink: null,
    attendeeCount: 0,
    attendeeNames: [],
    notesPreview: null,
    myResponse: null,
    icalUid: null,
    busyBlockerOf: null,
    recurring: false,
    syncState: "synced",
    syncError: null,
    createdBy: "sync",
    canWrite: true,
    sources: [{ eventId: n, calendarId: p.calendarId }],
    conflictWith: [],
    ...p,
  };
}

describe("mergeDuplicates", () => {
  it("merges same iCal UID across calendars into one block with all sources", () => {
    const a = occ({ calendarId: 1, start: "2026-12-09T10:00:00Z", end: "2026-12-09T11:00:00Z", icalUid: "x", title: "Steering" });
    const b = occ({ calendarId: 2, start: "2026-12-09T10:00:30Z", end: "2026-12-09T11:00:00Z", icalUid: "x", title: "Steering (copy)" });
    const out = mergeDuplicates([a, b]);
    expect(out).toHaveLength(1);
    expect(out[0].sources.map((s) => s.calendarId).sort()).toEqual([1, 2]);
  });
  it("merges same title + start + end within one minute", () => {
    const out = mergeDuplicates([
      occ({ calendarId: 1, start: "2026-12-09T10:00:00Z", end: "2026-12-09T11:00:00Z", title: "Board call" }),
      occ({ calendarId: 2, start: "2026-12-09T10:01:00Z", end: "2026-12-09T11:00:30Z", title: "board  call!" }),
    ]);
    expect(out).toHaveLength(1);
  });
  it("does not merge within the same calendar or with different times", () => {
    const out = mergeDuplicates([
      occ({ calendarId: 1, start: "2026-12-09T10:00:00Z", end: "2026-12-09T11:00:00Z" }),
      occ({ calendarId: 1, start: "2026-12-09T10:00:00Z", end: "2026-12-09T11:00:00Z" }),
      occ({ calendarId: 2, start: "2026-12-09T10:05:00Z", end: "2026-12-09T11:00:00Z" }),
    ]);
    expect(out).toHaveLength(3);
  });
  it("prefers a writable copy as primary", () => {
    const ro = occ({ calendarId: 4, start: "2026-12-09T10:00:00Z", end: "2026-12-09T11:00:00Z", icalUid: "y", canWrite: false });
    const rw = occ({ calendarId: 1, start: "2026-12-09T10:00:00Z", end: "2026-12-09T11:00:00Z", icalUid: "y" });
    const [m] = mergeDuplicates([ro, rw]);
    expect(m.calendarId).toBe(1);
    expect(m.sources[0].calendarId).toBe(1);
  });
});

describe("detectConflicts", () => {
  it("flags overlaps across calendars only, ignoring all-day, declined and blockers", () => {
    const a = occ({ calendarId: 1, start: "2026-12-08T13:00:00Z", end: "2026-12-08T14:00:00Z" });
    const b = occ({ calendarId: 2, start: "2026-12-08T13:30:00Z", end: "2026-12-08T14:30:00Z" });
    const sameCal = occ({ calendarId: 1, start: "2026-12-08T13:15:00Z", end: "2026-12-08T13:45:00Z" });
    const declined = occ({ calendarId: 3, start: "2026-12-08T13:00:00Z", end: "2026-12-08T14:00:00Z", myResponse: "declined" });
    const blocker = occ({ calendarId: 3, start: "2026-12-08T13:00:00Z", end: "2026-12-08T14:00:00Z", busyBlockerOf: 1 });
    const allDay = occ({ calendarId: 3, start: "2026-12-08T00:00:00Z", end: "2026-12-09T00:00:00Z", allDay: true });
    const c = detectConflicts([a, b, sameCal, declined, blocker, allDay]);
    expect(c).toHaveLength(2); // a↔b, sameCal↔b
    expect(a.conflictWith).toEqual([b.key]);
    expect(declined.conflictWith).toEqual([]);
    expect(blocker.conflictWith).toEqual([]);
    expect(c[0].start).toBe("2026-12-08T13:30:00.000Z".replace(".000", ""));
  });
  it("adjacent events don't conflict", () => {
    const c = detectConflicts([
      occ({ calendarId: 1, start: "2026-12-08T13:00:00Z", end: "2026-12-08T14:00:00Z" }),
      occ({ calendarId: 2, start: "2026-12-08T14:00:00Z", end: "2026-12-08T15:00:00Z" }),
    ]);
    expect(c).toHaveLength(0);
  });
});

describe("findFreeSlots", () => {
  const wh = { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 18 * 60 };
  const at = (d: number, h: number, m = 0) => zonedToUtc(2026, 12, d, h, m, 0, TZ);
  it("never overlaps busy time and respects work hours and the duration", () => {
    const busy = [
      { start: at(9, 9), end: at(9, 10, 30) },
      { start: at(9, 11), end: at(9, 12) },
      { start: at(9, 12, 30), end: at(9, 17) },
    ];
    const slots = findFreeSlots({ busy, from: at(9, 0), to: at(10, 0), durationMin: 60, workHoursOnly: true, workHours: wh, tz: TZ, now: at(8, 0) });
    expect(slots.map((s) => s.start)).toEqual([at(9, 17).toISOString()]); // 10:30–11 and 12–12:30 too short; 17–18 fits
    for (const s of slots) for (const b of busy) expect(Date.parse(s.end) <= b.start.getTime() || Date.parse(s.start) >= b.end.getTime()).toBe(true);
  });
  it("skips weekends with work hours only and starts at :00/:30 after now", () => {
    const slots = findFreeSlots({ busy: [], from: at(12, 0), to: at(15, 0), durationMin: 30, workHoursOnly: true, workHours: wh, tz: TZ, now: at(14, 9, 10) });
    expect(slots).toHaveLength(1); // Sat 12 + Sun 13 skipped, Mon 14 from 09:30
    expect(slots[0].start).toBe(at(14, 9, 30).toISOString());
  });
});

describe("pickTargetCalendar", () => {
  const cals = [
    { id: 1, canWrite: true, isDefaultTarget: true, enabled: true },
    { id: 2, canWrite: true, isDefaultTarget: false, enabled: true },
    { id: 4, canWrite: false, isDefaultTarget: false, enabled: true },
  ];
  const rules = [{ days: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 1080, calendarId: 2 }];
  it("uses the rule on weekdays 09–18, default otherwise", () => {
    expect(pickTargetCalendar(zonedToUtc(2026, 12, 9, 10, 0, 0, TZ), TZ, rules, cals)).toBe(2);
    expect(pickTargetCalendar(zonedToUtc(2026, 12, 9, 19, 0, 0, TZ), TZ, rules, cals)).toBe(1);
    expect(pickTargetCalendar(zonedToUtc(2026, 12, 12, 10, 0, 0, TZ), TZ, rules, cals)).toBe(1);
  });
  it("never returns a read-only calendar", () => {
    expect(pickTargetCalendar(new Date(), TZ, [{ days: [1, 2, 3, 4, 5, 6, 7], startMinute: 0, endMinute: 1440, calendarId: 4 }], cals)).toBe(1);
    expect(pickTargetCalendar(new Date(), TZ, [], [cals[2]])).toBeNull();
  });
});

it("freeMinutes subtracts merged busy intervals", () => {
  const f = new Date("2026-12-08T08:00:00Z");
  const t = new Date("2026-12-08T17:00:00Z");
  expect(freeMinutes([{ start: new Date("2026-12-08T09:00:00Z"), end: new Date("2026-12-08T10:00:00Z") }, { start: new Date("2026-12-08T09:30:00Z"), end: new Date("2026-12-08T10:30:00Z") }], f, t)).toBe(540 - 90);
});
