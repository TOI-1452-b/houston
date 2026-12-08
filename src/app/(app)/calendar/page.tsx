// Owned by milestone "8 · Calendar" (VITA-119..125). Design: docs/design/project/Calendar.dc.html.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { KpiCard, KpiRow } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";
import { getRange, getOpenTasks, getSummary, getTargetRules, getTaskBars, listCalendarViews } from "@/server/calendar/events";
import { listBlockerRules } from "@/server/calendar/blockers";
import { getPrefs } from "@/server/calendar/config";
import { redirectUri } from "@/server/calendar/accounts";
import { CALENDAR_COLORS } from "@/server/calendar/accounts";
import { addDays, parseYmd, startOfDay, startOfMonth, startOfWeek, ymd } from "@/server/calendar/time";
import { CalendarApp } from "@/components/calendar/CalendarApp";
import { CalendarToolbar } from "@/components/calendar/Toolbar";
import { formatDuration, formatNextFree } from "@/components/calendar/format";
import type { CalendarPageData, ViewMode } from "@/components/calendar/types";

export const metadata = { title: "Calendar" };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("calendar");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const prefs = await getPrefs();
  const { tz } = prefs;
  const view: ViewMode = str("view") === "day" || str("view") === "month" ? (str("view") as ViewMode) : "week";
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
  const [range, taskBars, openTasks, summary, targetRules, blockerRules] = await Promise.all([
    getRange({ from, to }, cals),
    getTaskBars(from, to),
    getOpenTasks(),
    getSummary(),
    getTargetRules(),
    listBlockerRules(),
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
    targetRules: targetRules.map((r) => ({ days: r.days, startMinute: r.startMinute, endMinute: r.endMinute, calendarId: r.calendarId })),
    blockerRules: blockerRules.map((r) => ({ id: r.id, sourceCalendarId: r.sourceCalendarId, targetCalendarId: r.targetCalendarId, enabled: r.enabled, workHoursOnly: r.workHoursOnly, skipAllDay: r.skipAllDay })),
    palette: CALENDAR_COLORS,
    openEventId: Number(str("event")) || null,
    findDuration: Number(str("find")) || null,
    openConnect: str("connect") === "1",
    openNew: str("new") === "1",
    flash: { connected: str("connected") ?? null, error: str("connectError") ?? null },
    redirectUris: { google: redirectUri("google"), microsoft: redirectUri("microsoft") },
  };

  return (
    <Shell crumbs={[{ label: "Calendar" }]}>
      <Page>
        <PageTitle title="Calendar" actions={<CalendarToolbar view={view} date={data.date} today={data.today} hasViewParam={!!str("view")} />} />
        <KpiRow>
          <KpiCard label="Events today" value={summary.eventsToday} />
          <KpiCard label="Free today" value={formatDuration(summary.freeTodayMin)} />
          <KpiCard label="This week" value={summary.thisWeek} />
          <KpiCard
            label="Next free hour"
            value={<span className="text-[28px] leading-[44px]">{formatNextFree(summary.nextFree?.start ?? null, tz)}</span>}
          />
        </KpiRow>
        <CalendarApp data={data} />
      </Page>
    </Shell>
  );
}
