import { describe, expect, it } from "vitest";
import { dueAlerts, nextOccurrenceAlerts, type SchedInput } from "./schedule";
import { expand, nextOccurrence } from "./lib/rrule";
import { fmtTime, zonedToUtc } from "./lib/time";
import { resolveAt } from "./lib/resolve";

const TZ = "Europe/Berlin";
const q = { tz: TZ, quietStart: "22:00", quietEnd: "07:00" };
const at = (y: number, m: number, d: number, h: number, mi = 0) => zonedToUtc(y, m, d, h, mi, TZ);
const base = (due: Date, over: Partial<SchedInput> = {}): SchedInput => ({
  id: 1,
  dueAt: due,
  occurrenceAt: due,
  alerts: [0, 10],
  alwaysSend: false,
  nagEveryMinutes: null,
  nagMax: null,
  reactedAt: null,
  createdAt: new Date(due.getTime() - 30 * 86400000),
  ...over,
});

/** Simulates the worker ticking every minute and returns the local times alerts fire. */
function simulate(r: SchedInput, from: Date, to: Date) {
  const seen = new Set<string>();
  const fired: string[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += 60000) {
    for (const a of dueAlerts(r, new Date(t), q)) {
      if (seen.has(a.key)) continue;
      seen.add(a.key);
      fired.push(`${fmtTime(new Date(t), TZ)} ${a.kind}${a.offset}`);
    }
  }
  return fired;
}

describe("acceptance: every Monday 09:00, 10 min before", () => {
  it("arrives at 08:50 and 09:00 Berlin time on both sides of the DST change", () => {
    const occ = expand("FREQ=WEEKLY;BYDAY=MO", at(2027, 3, 22, 9), TZ, { limit: 2 }).map((o) => o.at);
    // 22 Mar (CET) and 29 Mar (CEST, after the change on 28 Mar)
    for (const due of occ) {
      const fired = simulate(base(due), new Date(due.getTime() - 3600000), new Date(due.getTime() + 600000));
      expect(fired).toEqual(["08:50 alert10", "09:00 alert0"]);
    }
  });
});

describe("acceptance: repeating reminder over several weeks (QA REM-3)", () => {
  it("sends the advance alert for every occurrence, not just the first", () => {
    // Mirrors runReminderScheduler: the reminder moves to an occurrence only once it has passed.
    const rule = "FREQ=WEEKLY;BYDAY=MO";
    const start = at(2026, 12, 7, 9);
    let r = base(start);
    const seen = new Set<string>();
    const fired: string[] = [];
    for (let t = start.getTime() - 3600000; t <= at(2026, 12, 21, 9, 5).getTime(); t += 60000) {
      const now = new Date(t);
      const passed = expand(rule, start, TZ, { after: r.occurrenceAt!, before: now, limit: 50 }).at(-1);
      if (passed && r.occurrenceAt!.getTime() < now.getTime()) r = { ...r, dueAt: passed.at, occurrenceAt: passed.at };
      const next = nextOccurrence(rule, start, TZ, r.occurrenceAt!);
      const all = [...dueAlerts(r, now, q), ...(next ? nextOccurrenceAlerts(r, next.at, now, q) : [])];
      for (const a of all) {
        if (seen.has(a.key)) continue;
        seen.add(a.key);
        fired.push(`${now.toISOString().slice(5, 10)} ${fmtTime(now, TZ)} ${a.kind}${a.offset}`);
      }
    }
    expect(fired).toEqual([
      "12-07 08:50 alert10",
      "12-07 09:00 alert0",
      "12-14 08:50 alert10",
      "12-14 09:00 alert0",
      "12-21 08:50 alert10",
      "12-21 09:00 alert0",
    ]);
  });

  it("adds nothing when the reminder has no advance alert", () => {
    const due = at(2026, 12, 7, 9);
    expect(nextOccurrenceAlerts(base(due, { alerts: [0] }), at(2026, 12, 14, 9), at(2026, 12, 14, 8, 55), q)).toEqual([]);
  });
});

describe("dueAlerts", () => {
  it("never sends the same alert twice (stable keys)", () => {
    const due = at(2026, 12, 8, 16);
    const a = dueAlerts(base(due), new Date(due.getTime() + 60000), q);
    const b = dueAlerts(base(due), new Date(due.getTime() + 120000), q);
    expect(a.map((x) => x.key)).toEqual(b.map((x) => x.key));
  });

  it("holds alerts in quiet hours until they end, unless always send", () => {
    const due = at(2026, 12, 8, 23);
    expect(simulate(base(due, { alerts: [0] }), at(2026, 12, 8, 22, 50), at(2026, 12, 9, 7, 5))).toEqual(["07:00 alert0"]);
    expect(simulate(base(due, { alerts: [0], alwaysSend: true }), at(2026, 12, 8, 22, 50), at(2026, 12, 9, 7, 5))).toEqual(["23:00 alert0"]);
  });

  it("snoozed reminders only alert at the new time", () => {
    const occ = at(2026, 12, 8, 9);
    const due = at(2026, 12, 8, 10);
    expect(simulate(base(due, { occurrenceAt: occ }), at(2026, 12, 8, 9, 40), at(2026, 12, 8, 10, 5))).toEqual(["10:00 alert0"]);
  });

  it("nags every X min up to N times until there is a reply", () => {
    const due = at(2026, 12, 8, 9);
    const r = base(due, { alerts: [0], nagEveryMinutes: 15, nagMax: 3 });
    expect(simulate(r, at(2026, 12, 8, 8, 59), at(2026, 12, 8, 10, 30))).toEqual(["09:00 alert0", "09:15 nag1", "09:30 nag2", "09:45 nag3"]);
    expect(simulate({ ...r, reactedAt: at(2026, 12, 8, 9, 5) }, at(2026, 12, 8, 8, 59), at(2026, 12, 8, 10))).toEqual(["09:00 alert0"]);
  });

  it("skips advance alerts that were already in the past when created, and stale alerts", () => {
    const due = at(2026, 12, 8, 9);
    expect(simulate(base(due, { createdAt: at(2026, 12, 8, 8, 55) }), at(2026, 12, 8, 8, 55), at(2026, 12, 8, 9, 1))).toEqual(["09:00 alert0"]);
    expect(dueAlerts(base(due), at(2026, 12, 8, 16), q)).toEqual([]);
  });
});

describe("resolveAt (MCP)", () => {
  const now = at(2026, 12, 8, 14);
  it("reads ISO with and without offset in the user's time zone", () => {
    expect(resolveAt("2026-12-14T09:00", TZ, now)?.toISOString()).toBe("2026-12-14T08:00:00.000Z");
    expect(resolveAt("2026-12-14T09:00:00Z", TZ, now)?.toISOString()).toBe("2026-12-14T09:00:00.000Z");
    expect(resolveAt("tomorrow 16:00", TZ, now)?.toISOString()).toBe(at(2026, 12, 9, 16).toISOString());
  });
});
