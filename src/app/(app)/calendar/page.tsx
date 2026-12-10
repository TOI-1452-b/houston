// Owned by milestone "8 · Calendar" (VITA-119..125). Design: docs/design/project/Calendar.dc.html.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { headers } from "next/headers";
import { requireModule } from "@/server/guards";
import {
  getRange,
  getOpenTasks,
  getSummary,
  getTargetRules,
  getTaskBars,
  listCalendarViews,
} from "@/server/calendar/events";
import { listBlockerRules } from "@/server/calendar/blockers";
import { getPrefs } from "@/server/calendar/config";
import { setupStatus } from "@/server/connections";
import { getActiveModules } from "@/server/dashboard";
import { CALENDAR_COLORS } from "@/server/calendar/accounts";
import { addDays, parseYmd, startOfDay, startOfMonth, startOfWeek, ymd } from "@/server/calendar/time";
import { CalendarApp } from "@/components/calendar/CalendarApp";
import { CalendarToolbar } from "@/components/calendar/Toolbar";
import { formatDuration } from "@/components/calendar/format";
import { HIDDEN_KINDS, type CalendarPageData, type HiddenKind, type ViewMode } from "@/components/calendar/types";

export const metadata = { title: "Calendar" };

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireModule("calendar");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const prefs = await getPrefs();
  const { tz } = prefs;
  // Phones open on Day view (VITA-146); a narrow desktop window is switched by the toolbar.
  const phone = /\b(iPhone|iPod|Android.+Mobile|Mobile Safari)\b/i.test((await headers()).get("user-agent") ?? "");
  const asked = str("view");
  const view: ViewMode = asked === "day" || asked === "week" || asked === "month" ? asked : phone ? "day" : "week";
  const anchor = parseYmd(str("date") ?? "", tz) ?? startOfDay(new Date(), tz);

  let from: Date;
  let to: Date;
  if (view === "day") {
    from = startOfDay(anchor, tz);
    to = addDays(from, 1, tz);
  } else if (view === "week") {
    from = startOfWeek(anchor, tz);
    to = addDays(from, 7, tz);
  } else {
    from = startOfWeek(startOfMonth(anchor, tz), tz);
    to = addDays(from, 42, tz);
  }

  const cals = await listCalendarViews();
  const [range, taskBars, openTasks, summary, targetRules, blockerRules, setup, active] = await Promise.all([
    getRange({ from, to }, cals),
    getTaskBars(from, to),
    getOpenTasks(),
    getSummary(),
    getTargetRules(),
    listBlockerRules(),
    setupStatus(),
    getActiveModules(),
  ]);

  const days: string[] = [];
  for (let d = from; d < to; d = addDays(d, 1, tz)) days.push(ymd(d, tz));

  const data: CalendarPageData = {
    view,
    date: ymd(anchor, tz),
    today: ymd(new Date(), tz),
    tz,
    prefs,
    from: from.toISOString(),
    to: to.toISOString(),
    days,
    calendars: cals,
    occurrences: range.occurrences,
    conflicts: range.conflicts,
    taskBars,
    openTasks,
    targetRules: targetRules.map((r) => ({
      days: r.days,
      startMinute: r.startMinute,
      endMinute: r.endMinute,
      calendarId: r.calendarId,
    })),
    blockerRules: blockerRules.map((r) => ({
      id: r.id,
      sourceCalendarId: r.sourceCalendarId,
      targetCalendarId: r.targetCalendarId,
      enabled: r.enabled,
      workHoursOnly: r.workHoursOnly,
      skipAllDay: r.skipAllDay,
    })),
    palette: CALENDAR_COLORS,
    openEventId: Number(str("event")) || null,
    findDuration: Number(str("find")) || null,
    hidden: (str("hide") ?? "").split(",").filter((k): k is HiddenKind => (HIDDEN_KINDS as readonly string[]).includes(k)),
    openConnect: str("connect") === "1",
    openNew: str("new") === "1",
    flash: { connected: str("connected") ?? null, error: str("connectError") ?? null },
    connectReady: { google: setup.google.configured, microsoft: setup.microsoft.configured },
    activeModules: (["calendar", "mail"] as const).filter((m) => active.has(m)),
  };

  return (
    <Shell crumbs={[{ label: "Calendar" }]}>
      <Page full>
        <PageTitle
          title="Calendar"
          summary={summaryLine(summary.eventsToday, summary.freeTodayMin)}
          actions={<CalendarToolbar view={view} date={data.date} today={data.today} hasViewParam={!!str("view")} />}
        />
        <CalendarApp data={data} />
      </Page>
    </Shell>
  );
}

/**
 * One line instead of a row of stat cards: what today looks like. "Next free hour" is gone: the
 * "Find a free slot" tool answers that on the grid, and repeating it here made the line a "·"-chain.
 */
function summaryLine(eventsToday: number, freeMin: number) {
  if (eventsToday === 0) return freeMin > 0 ? `Nothing scheduled today, ${formatDuration(freeMin)} of work time free` : "Nothing scheduled today";
  const events = eventsToday === 1 ? "1 event today" : `${eventsToday} events today`;
  return freeMin > 0 ? `${events}, ${formatDuration(freeMin)} of work time still free` : `${events}, no work time left today`;
}
