// Owned by milestone "8 · Calendar" (VITA-123; presentation VITA-141). Overview tile; the whole tile links to /calendar.
// S: count + next · M: + free time and next card · L: design tile with the 08–20 day bar · XL: L + today's agenda.
import { Chip, Tile } from "@/components/ui/primitives";
import { Tile as PlainTile, TileTitle } from "@/components/ui/tile";
import { ClampText } from "@/components/ui/text";
import { calendarSummaryCached } from "@/server/overview";
import { cn } from "@/lib/cn";
import type { WidgetDef, WidgetProps } from "./types";
import Link from "next/link";
import { ContinueButton } from "@/components/connections/ContinueButton";
import { setupStatus } from "@/server/connections";
import type { DaySummary } from "@/server/calendar/events";
import { formatDuration, formatRange, relativeIn } from "@/components/calendar/format";
import { hhmm, minuteOfDay } from "@/server/calendar/time";

export const calendarWidget: WidgetDef = {
  id: "calendar",
  module: "calendar",
  title: "Calendar",
  description: "Today's events, free time, next meeting and conflicts across Google, Microsoft, iCloud and Proton.",
  sizes: ["S", "M", "L", "XL"],
  needs: "at least one connected calendar",
  component: (p) => <CalendarTile {...p} />,
};

async function CalendarTile({ size }: WidgetProps) {
  let s: DaySummary;
  try {
    s = await calendarSummaryCached();
  } catch {
    return <Empty text="Calendar is not available right now." />;
  }
  if (!s.calendars.total) return <Empty text="All your calendars in one place." cta />;

  const chip = <StatusChip s={s} />;
  if (size === "S")
    return (
      <Tile href="/calendar" className="h-full gap-3">
        <div className="flex items-center justify-between gap-3">
          <TileTitle>Calendar</TileTitle>
          {chip}
        </div>
        <Value n={s.eventsToday} />
        {s.next && (
          <div className="mt-auto flex min-w-0 flex-col gap-0.5 text-[13px]">
            <ClampText text={s.next.title} />
            <span className="text-muted">Next, {relativeIn(s.next.start)}</span>
          </div>
        )}
      </Tile>
    );

  const next = s.next && (
    <div className="bg-inner rounded-inner flex min-w-0 flex-[1_1_220px] items-center gap-3 px-4 py-3">
      <span className="w-[3px] self-stretch" style={{ background: s.next.color }} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-accent-text text-[12px]">Next, {relativeIn(s.next.start)}</span>
        <ClampText text={s.next.title} className="text-[15px] leading-snug" />
        <span className="text-muted truncate text-[12px]" title={s.next.calendarName}>
          <span className="num font-mono">{formatRange(s.next.start, s.next.end, s.tz, false)}</span> in{" "}
          {s.next.calendarName.split(" · ").pop()}
        </span>
      </span>
    </div>
  );

  if (size === "M")
    return (
      <Tile href="/calendar" className="h-full">
        <div className="flex items-center justify-between gap-3">
          <TileTitle>Calendar</TileTitle>
          {chip}
        </div>
        <Value n={s.eventsToday} free={s.freeTodayMin} />
        <div className="mt-auto flex">{next ?? <span className="text-muted text-[13px]">Nothing else today.</span>}</div>
      </Tile>
    );

  const bar = <DayBar s={s} />;
  const body = (
    <>
      <div className="flex items-center justify-between gap-3">
        <TileTitle>Calendar</TileTitle>
        {chip}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-5">
        <Value n={s.eventsToday} free={s.freeTodayMin} />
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
          <span className="text-muted text-[13px]">Today</span>
          <ul className="m-0 flex max-h-[200px] list-none flex-col gap-1 overflow-y-auto p-0 pr-1">
            {s.today.map((o) => (
              <li
                key={o.key}
                className={cn(
                  "rounded-inner flex items-center gap-2.5 px-2 py-1.5 text-[13px]",
                  Date.parse(o.end) < Date.parse(s.now) && "opacity-50",
                )}
              >
                <span className="h-2 w-2 shrink-0" style={{ background: o.color }} />
                <span className="text-muted num w-[52px] shrink-0 font-mono text-[12px]">
                  {o.allDay ? "All day" : hhmm(new Date(o.start), s.tz)}
                </span>
                <span className={cn("min-w-0 truncate", o.myResponse === "declined" && "line-through")} title={o.title}>
                  {o.title}
                </span>
                {o.conflictWith.length > 0 && (
                  <span className="text-accent-text ml-auto shrink-0 text-[12px]">Conflict</span>
                )}
              </li>
            ))}
            {!s.today.length && <li className="text-muted text-[13px]">No events today.</li>}
          </ul>
        </div>
      </div>
    </Tile>
  );
}

/** Only problems get a badge; "synced" is the normal state and states the obvious (ux-rules 6). */
function StatusChip({ s }: { s: DaySummary }) {
  if (s.conflictsToday > 0)
    return <Chip tone="accent">{s.conflictsToday === 1 ? "1 conflict" : `${s.conflictsToday} conflicts`}</Chip>;
  if (s.calendars.needsReconnect > 0) return <Chip tone="accent">Reconnect needed</Chip>;
  if (s.calendars.errors > 0) return <Chip tone="accent">Sync error</Chip>;
  return null;
}

function Value({ n, free }: { n: number; free?: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="big num text-[40px]">
        {n}
        <span className="text-muted ml-1.5 font-sans text-[15px] tracking-normal">{n === 1 ? "event today" : "events today"}</span>
      </div>
      {free != null && (
        <p className="text-muted m-0 -mt-2 text-[13px]">{formatDuration(free)} free in today&apos;s work hours</p>
      )}
    </div>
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
    <figure className="m-0 flex flex-col gap-1.5">
      <div
        className="bg-inner rounded-inner relative h-7"
        role="img"
        aria-label={`Your events today between 08:00 and 20:00: ${blocks.length}`}
      >
        {blocks.map((o) => {
          const a = minuteOfDay(new Date(o.start), s.tz);
          const b = Math.max(a + 10, minuteOfDay(new Date(o.end), s.tz) || 1440);
          if (b <= START || a >= START + SPAN) return null;
          return (
            <span
              key={o.key}
              title={`${hhmm(new Date(o.start), s.tz)} ${o.title}`}
              className={cn(
                "rounded-chip absolute top-1 bottom-1",
                o.conflictWith.length > 0 && "outline-accent outline outline-1",
              )}
              style={{
                left: pct(a),
                width: `calc(${pct(Math.min(b, START + SPAN))} - ${pct(a)})`,
                background: o.color,
                opacity: o.myResponse === "declined" ? 0.35 : 1,
              }}
            />
          );
        })}
        {now >= START && now <= START + SPAN && (
          <span
            className="bg-accent absolute -top-[3px] -bottom-[3px] w-0.5"
            style={{ left: pct(now) }}
          />
        )}
      </div>
      <div className="text-faint num flex justify-between font-mono text-[11px]">
        <span>08:00</span>
        <span>11:00</span>
        <span>14:00</span>
        <span>17:00</span>
        <span>20:00</span>
      </div>
      <figcaption className="text-muted text-[12px]">
        {now >= START && now <= START + SPAN
          ? "Today from 08:00 to 20:00; the amber line is now."
          : "Today from 08:00 to 20:00; hover a block for details."}
      </figcaption>
    </figure>
  );
}

async function Empty({ text, cta }: { text: string; cta?: boolean }) {
  if (!cta)
    return (
      <Tile href="/calendar" className="h-full">
        <TileTitle>Calendar</TileTitle>
        <div className="flex flex-1 flex-col items-start justify-center gap-3">
          <span className="text-muted text-sm">{text}</span>
        </div>
      </Tile>
    );
  // VITA-153: one click per account; not a link tile, so the buttons are the only targets.
  const setup = await setupStatus();
  return (
    <PlainTile className="h-full" title="Calendar">
      <div className="flex flex-1 flex-col items-start justify-center gap-3">
        <span className="text-muted text-sm">{text}</span>
        <div className="flex flex-wrap gap-2">
          <ContinueButton provider="google" ready={setup.google.configured} returnTo="/calendar" size="sm" />
          <ContinueButton provider="microsoft" ready={setup.microsoft.configured} returnTo="/calendar" size="sm" />
        </div>
        <Link href="/calendar?connect=1" className="text-muted hover:text-text text-[12px] underline-offset-2 hover:underline">
          iCloud or Proton
        </Link>
      </div>
    </PlainTile>
  );
}
