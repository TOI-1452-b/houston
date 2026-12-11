import { describe, expect, it } from "vitest";
import { expand, nextOccurrence, parseRRule, formatRRule } from "./rrule";
import { inQuietHours, quietHoursEnd, zonedToUtc, zonedParts, fmtTime } from "./time";
import { describeRRule, rruleToSpec, specToRRule } from "./repeat";
import { parseReminderText } from "./parse";

const TZ = "Europe/Berlin";
const berlin = (y: number, m: number, d: number, h: number, mi = 0) => zonedToUtc(y, m, d, h, mi, TZ);
const iso = (d: Date) => d.toISOString();

describe("time", () => {
  it("converts wall time to UTC across DST", () => {
    expect(iso(berlin(2027, 3, 22, 9))).toBe("2027-03-22T08:00:00.000Z"); // CET
    expect(iso(berlin(2027, 3, 29, 9))).toBe("2027-03-29T07:00:00.000Z"); // CEST
  });
  it("moves times in the spring-forward gap forward", () => {
    const t = berlin(2027, 3, 28, 2, 30);
    expect(fmtTime(t, TZ)).toBe("03:30");
  });
  it("detects quiet hours that wrap midnight and finds their end", () => {
    expect(inQuietHours(berlin(2026, 12, 8, 23), TZ, "22:00", "07:00")).toBe(true);
    expect(inQuietHours(berlin(2026, 12, 9, 6, 59), TZ, "22:00", "07:00")).toBe(true);
    expect(inQuietHours(berlin(2026, 12, 9, 7), TZ, "22:00", "07:00")).toBe(false);
    expect(iso(quietHoursEnd(berlin(2026, 12, 8, 23), TZ, "22:00", "07:00"))).toBe(iso(berlin(2026, 12, 9, 7)));
    expect(iso(quietHoursEnd(berlin(2026, 12, 9, 3), TZ, "22:00", "07:00"))).toBe(iso(berlin(2026, 12, 9, 7)));
    const noon = berlin(2026, 12, 9, 12);
    expect(quietHoursEnd(noon, TZ, "22:00", "07:00")).toBe(noon);
  });
  it("quiet hours follow the time zone", () => {
    const t = new Date("2026-12-08T22:30:00Z"); // 23:30 Berlin, 17:30 New York
    expect(inQuietHours(t, TZ, "22:00", "07:00")).toBe(true);
    expect(inQuietHours(t, "America/New_York", "22:00", "07:00")).toBe(false);
  });
});

describe("rrule", () => {
  it("round-trips", () => {
    const r = "FREQ=MONTHLY;BYDAY=2TU;COUNT=5";
    expect(formatRRule(parseRRule(r))).toBe(r);
    expect(() => parseRRule("FREQ=SECONDLY")).toThrow();
  });

  it("every Monday 09:00 stays 09:00 Berlin across the DST change", () => {
    const start = berlin(2027, 3, 15, 9);
    const occ = expand("FREQ=WEEKLY;BYDAY=MO", start, TZ, { limit: 4 }).map((o) => o.at);
    expect(occ.map((d) => fmtTime(d, TZ))).toEqual(["09:00", "09:00", "09:00", "09:00"]);
    expect(occ.map(iso)).toEqual([
      "2027-03-15T08:00:00.000Z",
      "2027-03-22T08:00:00.000Z",
      "2027-03-29T07:00:00.000Z",
      "2027-04-05T07:00:00.000Z",
    ]);
  });

  it("weekdays, interval weeks, COUNT and UNTIL", () => {
    const start = berlin(2026, 12, 11, 8); // Friday
    const wd = expand("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", start, TZ, { limit: 3 }).map((o) => zonedParts(o.at, TZ).wd);
    expect(wd).toEqual([4, 0, 1]);
    const biweekly = expand("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", berlin(2026, 12, 7, 9), TZ, { limit: 3 }).map((o) => zonedParts(o.at, TZ).d);
    expect(biweekly).toEqual([7, 21, 4]);
    expect(expand("FREQ=DAILY;COUNT=3", start, TZ, { limit: 10 })).toHaveLength(3);
    expect(expand("FREQ=DAILY;UNTIL=20261213T235959Z", start, TZ, { limit: 10 })).toHaveLength(3);
  });

  it("COUNT counts past occurrences too", () => {
    const start = berlin(2026, 12, 1, 9);
    const after = berlin(2026, 12, 2, 12);
    const r = expand("FREQ=DAILY;COUNT=3", start, TZ, { after, limit: 10 });
    expect(r.map((o) => o.index)).toEqual([2]);
  });

  it("monthly by day, nth weekday, last day and yearly", () => {
    const tenth = expand("FREQ=MONTHLY;BYMONTHDAY=10", berlin(2026, 12, 10, 9), TZ, { limit: 2 }).map((o) => zonedParts(o.at, TZ));
    expect(tenth.map((p) => `${p.m}/${p.d}`)).toEqual(["12/10", "1/10"]);
    const secondTue = expand("FREQ=MONTHLY;BYDAY=2TU", berlin(2026, 12, 8, 9), TZ, { limit: 3 }).map((o) => zonedParts(o.at, TZ).d);
    expect(secondTue).toEqual([8, 12, 9]); // Dec 8, Jan 12, Feb 9
    const last = expand("FREQ=MONTHLY;BYMONTHDAY=-1", berlin(2027, 1, 31, 9), TZ, { limit: 2 }).map((o) => zonedParts(o.at, TZ).d);
    expect(last).toEqual([31, 28]);
    const day31 = expand("FREQ=MONTHLY;BYMONTHDAY=31", berlin(2027, 1, 31, 9), TZ, { limit: 2 }).map((o) => zonedParts(o.at, TZ).m);
    expect(day31).toEqual([1, 3]); // February skipped
    const yearly = expand("FREQ=YEARLY", berlin(2027, 3, 3, 8), TZ, { limit: 2 }).map((o) => zonedParts(o.at, TZ).y);
    expect(yearly).toEqual([2027, 2028]);
  });

  it("every 2 h between 09 and 19", () => {
    const start = berlin(2026, 12, 8, 9);
    const r = expand("FREQ=HOURLY;BYHOUR=9,11,13,15,17,19;BYMINUTE=0", start, TZ, { limit: 7 }).map((o) => fmtTime(o.at, TZ));
    expect(r).toEqual(["09:00", "11:00", "13:00", "15:00", "17:00", "19:00", "09:00"]);
  });

  it("nextOccurrence and one-offs", () => {
    const start = berlin(2026, 12, 8, 16);
    expect(nextOccurrence(null, start, TZ, berlin(2026, 12, 8, 15))?.at).toEqual(start);
    expect(nextOccurrence(null, start, TZ, berlin(2026, 12, 8, 17))).toBeNull();
  });
});

describe("repeat spec", () => {
  const start = berlin(2026, 12, 14, 9); // Monday
  it("builds rules", () => {
    expect(specToRRule({ kind: "never" }, start, TZ)).toBeNull();
    expect(specToRRule({ kind: "weekly" }, start, TZ)).toBe("FREQ=WEEKLY;BYDAY=MO");
    expect(specToRRule({ kind: "weekdays", ends: { mode: "after", count: 10 } }, start, TZ)).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=10");
    expect(specToRRule({ kind: "monthly", monthly: "nth" }, start, TZ)).toBe("FREQ=MONTHLY;BYDAY=2MO");
    expect(specToRRule({ kind: "custom", interval: 2, unit: "hours", windowStart: 9, windowEnd: 19 }, start, TZ)).toBe(
      "FREQ=HOURLY;BYHOUR=9,11,13,15,17,19;BYMINUTE=0",
    );
  });
  it("maps back and describes", () => {
    expect(rruleToSpec("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR").kind).toBe("weekdays");
    expect(rruleToSpec("FREQ=HOURLY;BYHOUR=9,11,13;BYMINUTE=0")).toMatchObject({ kind: "custom", unit: "hours", interval: 2, windowStart: 9 });
    expect(describeRRule("FREQ=WEEKLY;BYDAY=MO", start, TZ)).toBe("weekly");
    expect(describeRRule("FREQ=WEEKLY;BYDAY=MO,WE,FR", start, TZ)).toBe("Mon, Wed, Fri");
    expect(describeRRule("FREQ=MONTHLY;BYMONTHDAY=10", start, TZ)).toBe("monthly on the 10th");
    expect(describeRRule("FREQ=HOURLY;BYHOUR=9,11,13,15,17,19;BYMINUTE=0", start, TZ)).toBe("every 2 h, 09–19");
  });
});

describe("natural language", () => {
  const now = berlin(2026, 12, 8, 14, 2); // Tuesday 14:02
  const p = (t: string) => parseReminderText(t, { now, tz: TZ });

  it("weekly with an advance alert and channel", () => {
    const r = p("Every Monday at 9, remind me via WhatsApp to send the weekly report, 10 minutes before too")!;
    expect(r.rrule).toBe("FREQ=WEEKLY;BYDAY=MO");
    expect(iso(r.startAt)).toBe(iso(berlin(2026, 12, 14, 9)));
    expect(r.alerts).toEqual([0, 10]);
    expect(r.channels).toEqual(["whatsapp"]);
    expect(r.title).toBe("Send the weekly report");
    expect(r.chip).toBe("Mon 09:00 · weekly");
  });

  it("design example", () => {
    const r = p("remind me every Monday at 9 to send the weekly report")!;
    expect(r.title).toBe("Send the weekly report");
    expect(r.chip).toBe("Mon 09:00 · weekly");
  });

  it("one-off today on Telegram", () => {
    const r = p("Remind me on Telegram at 16:00 to call the notary")!;
    expect(r.rrule).toBeNull();
    expect(iso(r.startAt)).toBe(iso(berlin(2026, 12, 8, 16)));
    expect(r.channels).toEqual(["telegram"]);
    expect(r.title).toBe("Call the notary");
  });

  it("time already passed today moves to tomorrow", () => {
    const r = p("call mum at 9")!;
    expect(iso(r.startAt)).toBe(iso(berlin(2026, 12, 9, 9)));
  });

  it("every weekday at 08:00 via Telegram", () => {
    const r = p("every weekday at 08:00 via Telegram stand-up notes")!;
    expect(r.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    expect(iso(r.startAt)).toBe(iso(berlin(2026, 12, 9, 8)));
    expect(r.title).toBe("Stand-up notes");
  });

  it("interval in a window", () => {
    const r = p("drink water every 2 h between 9 and 19")!;
    expect(r.rrule).toBe("FREQ=HOURLY;BYHOUR=9,11,13,15,17,19;BYMINUTE=0");
    expect(fmtTime(r.startAt, TZ)).toBe("15:00");
    expect(r.title).toBe("Drink water");
  });

  it("dates, relative times and monthly", () => {
    expect(iso(p("tomorrow at 10:30 dentist")!.startAt)).toBe(iso(berlin(2026, 12, 9, 10, 30)));
    expect(iso(p("in 2 hours check oven")!.startAt)).toBe(iso(new Date(now.getTime() + 2 * 3600000)));
    const b = p("Mum's birthday on 3 March at 8, 3 days before")!;
    expect(iso(b.startAt)).toBe(iso(berlin(2027, 3, 3, 8)));
    expect(b.alerts).toEqual([0, 4320]);
    const tax = p("VAT return every month on the 10th at 9")!;
    expect(tax.rrule).toBe("FREQ=MONTHLY;BYMONTHDAY=10");
    expect(iso(tax.startAt)).toBe(iso(berlin(2026, 12, 10, 9)));
    const rent = p("pay rent on the 1st of every month")!;
    expect(rent.title).toBe("Pay rent");
    expect(rent.rrule).toBe("FREQ=MONTHLY;BYMONTHDAY=1");
    const tue = p("team sync every 2nd tuesday at 11")!;
    expect(tue.rrule).toBe("FREQ=MONTHLY;BYDAY=2TU");
    expect(iso(tue.startAt)).toBe(iso(berlin(2027, 1, 12, 11)));
    expect(iso(p("on friday 4pm submit timesheet")!.startAt)).toBe(iso(berlin(2026, 12, 11, 16)));
  });

  it("returns null without a time", () => {
    expect(p("buy milk")).toBeNull();
  });

  it("every 2 weeks on a weekday (QA REM-1)", () => {
    const r = p("every 2 weeks on tuesday and thursday at 10 review")!;
    expect(r.rrule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH");
    expect(iso(r.startAt)).toBe(iso(berlin(2026, 12, 10, 10)));
    expect(r.title).toBe("Review");
  });

  it("last weekday of every month (QA REM-2)", () => {
    const a = p("on the last friday of every month at 16 review")!;
    expect(a.rrule).toBe("FREQ=MONTHLY;BYDAY=-1FR");
    expect(iso(a.startAt)).toBe(iso(berlin(2026, 12, 25, 16)));
    expect(a.title).toBe("Review");
    const b = p("every month on the 2nd tuesday at 10 jour fixe")!;
    expect(b.rrule).toBe("FREQ=MONTHLY;BYDAY=2TU");
    // 2nd Tuesday of December (the 8th, 10:00) has passed: next is 12 Jan.
    expect(iso(b.startAt)).toBe(iso(berlin(2027, 1, 12, 10)));
  });

  it("bare hour after a date word (QA REM-4)", () => {
    const a = p("tomorrow 15 call mom")!;
    expect(a.title).toBe("Call mom");
    expect(iso(a.startAt)).toBe(iso(berlin(2026, 12, 9, 15)));
    expect(iso(p("fri 9:30 review")!.startAt)).toBe(iso(berlin(2026, 12, 11, 9, 30)));
    expect(iso(p("tonight at 8 call")!.startAt)).toBe(iso(berlin(2026, 12, 8, 20)));
    // Numbers that aren't times stay in the title / alerts.
    expect(p("tomorrow 2 days before rent")!.alerts).toEqual([0, 2880]);
  });
});
