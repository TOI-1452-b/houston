// Owned by milestone "8 · Calendar" (VITA-123). Overview tile; the whole tile links to /calendar.
// S: count + next · M: + free time and next card · L: design tile with the 08–20 day bar · XL: L + today's agenda.
import { Tile } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { WidgetDef, WidgetProps } from "./types";
import { getSummary, type DaySummary } from "@/server/calendar/events";
import { formatDuration, formatRange, relativeIn } from "@/components/calendar/format";
import { hhmm, minuteOfDay } from "@/server/calendar/time";

export const calendarWidget: WidgetDef = {
  id: "calendar",
  module: "calendar",
  title: "Calendar",
  description: "Today's events, free time, next meeting and conflicts across Google, Microsoft, iCloud and Proton.",
  sizes: ["S", "M", "L", "XL"],
  needs: "At least one connected calendar.",
  component: (p) => <CalendarTile {...p} />,
};

async function CalendarTile({ size }: WidgetProps) {
  let s: DaySummary;
  try {
    s = await getSummary();
  } catch {
    return <Empty text="Calendar is not available right now." />;
  }
  if (!s.calendars.total) return <Empty text="All your calendars in one place." cta />;

  const chip = <StatusChip s={s} />;
  if (size === "S")
    return (
      <Tile href="/calendar" className="h-full gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="lbl">Calendar</span>
          {s.conflictsToday > 0 && <Dot accent />}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="big text-[56px]">{s.eventsToday}</span>
          <span className="text-muted text-[13px]">events today</span>
        </div>
        {s.next && (
          <span className="text-muted truncate font-mono text-[11px]">
            Next · {relativeIn(s.next.start)} · {s.next.title}
          </span>
        )}
      </Tile>
    );

  const next = s.next && (
    <div className="bg-inner flex min-w-0 flex-[1_1_220px] items-center gap-3.5 rounded-2xl px-4 py-3.5">
      <span className="w-1 self-stretch rounded-sm" style={{ background: s.next.color }} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="lbl text-accent">Next · {relativeIn(s.next.start)}</span>
        <span className="truncate text-[15px]">{s.next.title}</span>
        <span className="text-muted truncate font-mono text-[11px]">
          {formatRange(s.next.start, s.next.end, s.tz, false)} · {s.next.calendarName}
        </span>
      </span>
    </div>
  );

  if (size === "M")
    return (
      <Tile href="/calendar" className="h-full">
        <div className="flex items-center justify-between gap-2">
          <span className="lbl">Calendar</span>
          {chip}
        </div>
        <div className="flex items-end gap-4">
          <span className="big text-[56px]">{s.eventsToday}</span>
          <span className="text-muted pb-1 text-[13px]">
            events today
            <br />
            {formatDuration(s.freeTodayMin)} free
          </span>
        </div>
        {next ?? <span className="text-muted text-[13px]">Nothing else today.</span>}
      </Tile>
    );

  const bar = <DayBar s={s} />;
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="lbl">Calendar</span>
        {chip}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-5">
        <div className="flex flex-col gap-1.5">
          <span className="big text-[64px]">{s.eventsToday}</span>
          <span className="text-muted text-[13px]">
            events today
            <br />
            {formatDuration(s.freeTodayMin)} free
          </span>
        </div>
        {next ?? <span className="text-muted flex-[1_1_220px] text-[13px]">Nothing else today.</span>}
      </div>
      {bar}
    </>
  );
  if (size === "L")
    return (
      <Tile href="/calendar" className="h-full">
        {body}
      </Tile>
    );

  // XL: tile + today's agenda list
  return (
    <Tile href="/calendar" className="h-full">
      <div className="flex flex-wrap gap-6">
        <div className="flex min-w-[280px] flex-[2_1_360px] flex-col gap-5">{body}</div>
        <div className="flex min-w-[220px] flex-[1_1_240px] flex-col gap-2">
          <span className="lbl">Today</span>
          <ul className="m-0 flex max-h-[200px] list-none flex-col gap-1 overflow-y-auto p-0 pr-1">
            {s.today.map((o) => (
              <li key={o.key} className={cn("flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13px]", Date.parse(o.end) < Date.parse(s.now) && "opacity-50")}>
                <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: o.color }} />
                <span className="text-muted w-[42px] shrink-0 font-mono text-[11px]">{o.allDay ? "all-day" : hhmm(new Date(o.start), s.tz)}</span>
                <span className={cn("truncate", o.myResponse === "declined" && "line-through")}>{o.title}</span>
                {o.conflictWith.length > 0 && <span className="text-accent ml-auto shrink-0 font-mono text-[9px] uppercase">conflict</span>}
              </li>
            ))}
            {!s.today.length && <li className="text-muted text-[13px]">No events today.</li>}
          </ul>
        </div>
      </div>
    </Tile>
  );
}

function StatusChip({ s }: { s: DaySummary }) {
  const base = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] whitespace-nowrap";
  if (s.conflictsToday > 0) return <span className={cn(base, "text-accent bg-[rgba(240,138,110,.14)]")}>{s.conflictsToday === 1 ? "1 conflict" : `${s.conflictsToday} conflicts`}</span>;
  if (s.calendars.needsReconnect > 0) return <span className={cn(base, "text-accent bg-[rgba(240,138,110,.14)]")}>{s.calendars.needsReconnect} needs reconnect</span>;
  if (s.calendars.errors > 0) return <span className={cn(base, "text-accent bg-[rgba(240,138,110,.14)]")}>sync error</span>;
  return (
    <span className={cn(base, "bg-chip text-[#C9C6BE]")}>
      {s.calendars.total} {s.calendars.total === 1 ? "calendar" : "calendars"} · synced
    </span>
  );
}

/** 08–20 day bar with colored blocks and a now-line. */
function DayBar({ s }: { s: DaySummary }) {
  const START = 8 * 60;
  const SPAN = 12 * 60;
  const pct = (m: number) => `${Math.max(0, Math.min(100, ((m - START) / SPAN) * 100))}%`;
  const now = minuteOfDay(new Date(), s.tz);
  const blocks = s.today.filter((o) => !o.allDay && o.busyBlockerOf == null);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="bg-inner relative h-7 rounded-[10px]" aria-label="Today from 08:00 to 20:00">
        {blocks.map((o) => {
          const a = minuteOfDay(new Date(o.start), s.tz);
          const b = Math.max(a + 10, minuteOfDay(new Date(o.end), s.tz) || 1440);
          if (b <= START || a >= START + SPAN) return null;
          return (
            <span
              key={o.key}
              title={`${hhmm(new Date(o.start), s.tz)} ${o.title}`}
              className={cn("absolute top-1 bottom-1 rounded-md", o.conflictWith.length > 0 && "outline-accent outline outline-1")}
              style={{ left: pct(a), width: `calc(${pct(Math.min(b, START + SPAN))} - ${pct(a)})`, background: o.color, opacity: o.myResponse === "declined" ? 0.35 : 1 }}
            />
          );
        })}
        {now >= START && now <= START + SPAN && <span className="bg-accent absolute -top-[3px] -bottom-[3px] w-0.5 rounded-[1px]" style={{ left: pct(now) }} />}
      </div>
      <div className="text-faint flex justify-between font-mono text-[10px]">
        <span>08</span>
        <span>11</span>
        <span>14</span>
        <span>17</span>
        <span>20</span>
      </div>
    </div>
  );
}

function Dot({ accent }: { accent?: boolean }) {
  return <span className={cn("h-2 w-2 rounded-full", accent ? "bg-accent" : "bg-ok")} aria-label={accent ? "Conflict today" : undefined} />;
}

function Empty({ text, cta }: { text: string; cta?: boolean }) {
  return (
    <Tile href={cta ? "/calendar?connect=1" : "/calendar"} className="h-full">
      <span className="lbl">Calendar</span>
      <div className="flex flex-1 flex-col items-start justify-center gap-3">
        <span className="text-muted text-sm">{text}</span>
        {cta && <span className="bg-text text-ground rounded-full px-4 py-2 text-[13px] font-medium">Connect your first calendar</span>}
      </div>
    </Tile>
  );
}
