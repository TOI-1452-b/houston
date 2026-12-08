// Calendar sample data (only with --sample): four sample accounts (no provider behind them,
// writes complete locally) and a realistic week with a recurring series, a merged duplicate,
// a conflict, a declined invite and read-only Proton events. Idempotent.
import { count } from "drizzle-orm";
import { db } from "../index";
import { calendarAccounts, calendarEvents, calendars, calendarTargetRules } from "../schema";
import type { SeedFn } from "./index";
import { getSetting } from "@/lib/settings";
import { startOfWeek, zonedParts, zonedToUtc } from "@/server/calendar/time";

export const seedCalendar: SeedFn = async ({ sample }) => {
  if (!sample) return;
  if ((await db.select({ n: count() }).from(calendarAccounts))[0].n > 0) return;
  const tz = await getSetting<string>("profile.timezone", "Europe/Berlin");

  const acc = await db
    .insert(calendarAccounts)
    .values([
      { provider: "google", label: "Google", accountName: "personal@example.com", status: "ok", sample: true, lastSyncAt: new Date() },
      { provider: "microsoft", label: "Microsoft", accountName: "work@example.com", status: "ok", sample: true, lastSyncAt: new Date() },
      { provider: "icloud", label: "iCloud", accountName: "Family · CalDAV", status: "ok", sample: true, lastSyncAt: new Date() },
      { provider: "proton", label: "Proton", accountName: "Shared link", status: "ok", sample: true, lastSyncAt: new Date() },
    ])
    .returning();
  const [g, m, a, p] = await db
    .insert(calendars)
    .values([
      { accountId: acc[0].id, remoteId: "sample-personal", name: "Personal", color: "#7FA6D9", isDefaultTarget: true },
      { accountId: acc[1].id, remoteId: "sample-work", name: "Calendar", alias: "Work", color: "#A89BE0" },
      { accountId: acc[2].id, remoteId: "sample-family", name: "Family", color: "#E0B567" },
      { accountId: acc[3].id, remoteId: "ics", name: "Proton", color: "#8DB8A9", canWrite: false },
    ])
    .returning();
  await db.insert(calendarTargetRules).values({ days: [1, 2, 3, 4, 5], startMinute: 9 * 60, endMinute: 18 * 60, calendarId: m.id, position: 0 });

  const week = zonedParts(startOfWeek(new Date(), tz), tz);
  const at = (day: number, h: number) => zonedToUtc(week.y, week.m, week.d + day, Math.floor(h), Math.round((h % 1) * 60), 0, tz);
  let n = 0;
  const ev = (cal: typeof g, day: number, h: number, dur: number, title: string, extra: Partial<typeof calendarEvents.$inferInsert> = {}) => ({
    calendarId: cal.id,
    remoteId: `sample-${++n}`,
    icalUid: `sample-${n}@example.com`,
    title,
    startsAt: at(day, h),
    endsAt: at(day, h + dur),
    timeZone: tz,
    ...extra,
  });
  const people = [
    { email: "anna@example.com", name: "Anna", response: "accepted" as const, organizer: true },
    { email: "work@example.com", name: "Me", response: "accepted" as const },
  ];
  await db.insert(calendarEvents).values([
    ev(m, 0, 9, 0.5, "Standup", { rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", startsAt: at(-14, 9), endsAt: at(-14, 9.5), videoLink: "https://teams.microsoft.com/l/meetup-join/sample", attendees: people, myResponse: "accepted" }),
    ev(m, 0, 10, 1, "Deal sync", { attendees: people, myResponse: "accepted", location: "Room 4.12" }),
    ev(g, 0, 12.5, 1, "Lunch with Jonas", { location: "Café Central" }),
    ev(m, 0, 14, 1.5, "DD review", { attendees: people, myResponse: "accepted", notes: "Go through the data room index and open questions." }),
    ev(g, 1, 10, 1.5, "Fund thesis", { notes: "Focus block." }),
    ev(p, 1, 13, 1, "Dentist", { location: "Praxis Dr. Weber" }),
    ev(m, 1, 14, 0.75, "Data room call", { attendees: people, myResponse: "accepted", videoLink: "https://zoom.us/j/1234567890" }),
    ev(g, 1, 14.5, 1, "Call with notary", { location: "Phone" }),
    // Same meeting in two calendars → merged into one block.
    ev(m, 2, 11, 1, "Steering committee", { icalUid: "steering@example.com", attendees: people, myResponse: "accepted", videoLink: "https://meet.google.com/abc-defg-hij" }),
    ev(g, 2, 11, 1, "Steering committee", { icalUid: "steering@example.com" }),
    ev(a, 2, 18, 1.5, "CrossFit", { rrule: "FREQ=WEEKLY;BYDAY=WE,FR", startsAt: at(-7, 18), endsAt: at(-7, 19.5) }),
    ev(m, 3, 15, 1, "Vendor pitch", { attendees: people, myResponse: "declined" }),
    ev(g, 3, 16, 1, "Founder chat", { videoLink: "https://meet.google.com/xyz-abcd-efg" }),
    ev(g, 4, 13, 1, "Digest review"),
    ev(a, 5, 10, 2, "Family brunch", { location: "Home" }),
    ev(p, 6, 15, 1, "Call parents"),
    ev(a, 4, 0, 24, "School holiday", { allDay: true, timeZone: null, startsAt: new Date(Date.UTC(week.y, week.m - 1, week.d + 4)), endsAt: new Date(Date.UTC(week.y, week.m - 1, week.d + 5)) }),
  ]);
};
