// User-level calendar preferences (non-secret settings).
import { getSetting, setSetting } from "@/lib/settings";
import { DEFAULT_WORK_HOURS, type WorkHours } from "./pure";
import { isValidTimeZone } from "./time";

export type CalendarPrefs = {
  tz: string;
  workHours: WorkHours;
  secondTz: string | null;
  weekNumbers: boolean;
};

export async function getUserTz(): Promise<string> {
  const tz = await getSetting<string>("profile.timezone", "Europe/Berlin");
  return isValidTimeZone(tz) ? tz : "Europe/Berlin";
}

export async function getPrefs(): Promise<CalendarPrefs> {
  const [tz, workHours, secondTz, weekNumbers] = await Promise.all([
    getUserTz(),
    getSetting<WorkHours>("calendar.workHours", DEFAULT_WORK_HOURS),
    getSetting<string | null>("calendar.secondTz", null),
    getSetting<boolean>("calendar.weekNumbers", true),
  ]);
  return { tz, workHours: workHours ?? DEFAULT_WORK_HOURS, secondTz: isValidTimeZone(secondTz) ? secondTz : null, weekNumbers: weekNumbers !== false };
}

export async function savePrefs(p: Partial<Omit<CalendarPrefs, "tz">>) {
  if (p.workHours) {
    const { days, start, end } = p.workHours;
    if (!(start >= 0 && end <= 1440 && start < end) || !days.every((d) => d >= 1 && d <= 7)) throw new Error("Invalid work hours.");
    await setSetting("calendar.workHours", { days: [...new Set(days)].sort(), start, end });
  }
  if (p.secondTz !== undefined) {
    if (p.secondTz && !isValidTimeZone(p.secondTz)) throw new Error("Unknown time zone.");
    await setSetting("calendar.secondTz", p.secondTz || null);
  }
  if (p.weekNumbers !== undefined) await setSetting("calendar.weekNumbers", p.weekNumbers);
}
