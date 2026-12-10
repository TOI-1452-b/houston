// Owned by milestone "8 · Calendar" (VITA-119..125). Settings › Calendar: where new events go, work
// hours and view, busy blockers (was the "Calendar settings" dialog of the calendar page).
import { CalendarSettingsPanel } from "@/components/calendar/SettingsCards";
import { listBlockerRules } from "@/server/calendar/blockers";
import { getPrefs } from "@/server/calendar/config";
import { getTargetRules, listCalendarViews } from "@/server/calendar/events";

export async function CalendarSection() {
  const [calendars, targetRules, blockerRules, prefs] = await Promise.all([
    listCalendarViews(),
    getTargetRules(),
    listBlockerRules(),
    getPrefs(),
  ]);
  return (
    <CalendarSettingsPanel
      calendars={calendars}
      prefs={prefs}
      targetRules={targetRules.map((r) => ({
        days: r.days,
        startMinute: r.startMinute,
        endMinute: r.endMinute,
        calendarId: r.calendarId,
      }))}
      blockerRules={blockerRules.map((r) => ({
        id: r.id,
        sourceCalendarId: r.sourceCalendarId,
        targetCalendarId: r.targetCalendarId,
        enabled: r.enabled,
        workHoursOnly: r.workHoursOnly,
        skipAllDay: r.skipAllDay,
      }))}
    />
  );
}
