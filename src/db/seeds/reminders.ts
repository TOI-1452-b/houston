// Reminders seed (milestone 11). Idempotent: default notification prefs always;
// sample reminders only with --sample and only when the table is empty.
import { count } from "drizzle-orm";
import { db } from "../index";
import { reminders } from "../schema";
import { getSetting, setSetting } from "../../lib/settings";
import { DEFAULT_PREFS } from "../../server/notify/prefs";
import { createReminder } from "../../server/reminders/service";
import { addDays, zonedParts, zonedToUtc } from "../../server/reminders/lib/time";
import type { SeedFn } from "./index";

export const seedReminders: SeedFn = async ({ sample }) => {
  if (!(await getSetting("notify.prefs", null))) await setSetting("notify.prefs", DEFAULT_PREFS);
  if (!sample) return;
  if ((await db.select({ n: count() }).from(reminders))[0].n > 0) return;
  const tz = await getSetting<string>("profile.timezone", "Europe/Berlin");
  const now = new Date();
  const p = zonedParts(now, tz);
  const at = (days: number, h: number, mi = 0) => {
    const d = addDays(p.y, p.m, p.d, days);
    return zonedToUtc(d.y, d.m, d.d, h, mi, tz);
  };
  const nextWeekday = (wd: number, h: number) => at(((wd - p.wd + 7) % 7) || 7, h);
  const twoHoursAgo = new Date(now.getTime() - 2 * 3600000);
  const tp = zonedParts(twoHoursAgo, tz);
  await createReminder({
    title: "Call the notary about the signed draft",
    message: "Ask about the signed draft and the appointment for the closing.",
    startAt: zonedToUtc(tp.y, tp.m, tp.d, tp.h, 0, tz),
    timeZone: tz,
    channels: ["whatsapp"],
    alerts: [0],
    link: { type: "task", id: 1, label: "Task · Atlas closing" },
  });
  await createReminder({
    title: "Drink water & stretch",
    message: "Stand up, stretch, refill the bottle.",
    startAt: at(0, 9),
    timeZone: tz,
    rrule: "FREQ=HOURLY;BYHOUR=9,11,13,15,17,19;BYMINUTE=0",
    channels: ["telegram"],
  });
  await createReminder({
    title: "CrossFit bag packen",
    message: "Shoes, belt, chalk, water.",
    startAt: at(0, 20, 30),
    timeZone: tz,
    rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR",
    channels: ["telegram"],
  });
  await createReminder(
    {
      title: "Send the weekly report",
      message: "Weekly status to the steering group: done, next, risks.",
      startAt: nextWeekday(0, 9),
      timeZone: tz,
      rrule: "FREQ=WEEKLY;BYDAY=MO",
      channels: ["whatsapp", "telegram"],
      alerts: [0, 10],
      nagEveryMinutes: 15,
      nagMax: 3,
      link: { type: "project", id: 1, label: "Project · Request Tracker" },
    },
    "claude_mcp",
  );
  await createReminder({
    title: "VAT advance return (ELSTER)",
    message: "Submit the VAT advance return in ELSTER.",
    startAt: zonedToUtc(p.d < 10 ? p.y : p.m === 12 ? p.y + 1 : p.y, p.d < 10 ? p.m : (p.m % 12) + 1, 10, 9, 0, tz),
    timeZone: tz,
    rrule: "FREQ=MONTHLY;BYMONTHDAY=10",
    channels: ["mail", "whatsapp"],
  });
  await createReminder({
    title: "Mum's birthday",
    message: "Order flowers, call in the morning.",
    startAt: zonedToUtc(p.m > 3 || (p.m === 3 && p.d >= 3) ? p.y + 1 : p.y, 3, 3, 8, 0, tz),
    timeZone: tz,
    rrule: "FREQ=YEARLY",
    channels: ["whatsapp", "mail"],
    alerts: [0, 4320],
    link: { type: "event", id: 1, label: "Event · Calendar" },
  });
};
