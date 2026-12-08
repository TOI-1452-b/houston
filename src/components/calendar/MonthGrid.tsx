"use client";
// Month view: 6 weeks, up to 3 events per day, "+n more" opens the day.
import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { parseYmd, zonedParts } from "@/server/calendar/time";
import type { CalendarView, Occurrence } from "./types";
import { EventChip, type GridHandlers } from "./TimeGrid";

const NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function MonthGrid({
  days,
  month,
  today,
  tz,
  occurrences,
  calendars,
  highlightCal,
  selectedKey,
  handlers,
  onOpenDay,
}: {
  days: string[];
  month: number;
  today: string;
  tz: string;
  occurrences: Occurrence[];
  calendars: CalendarView[];
  highlightCal: number | null;
  selectedKey: string | null;
  handlers: Pick<GridHandlers, "onOpen" | "onHover" | "onLeave">;
  onOpenDay: (ymd: string) => void;
}) {
  const calMap = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const cells = useMemo(
    () =>
      days.map((d) => {
        const start = parseYmd(d, tz)!;
        const next = parseYmd(new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1)).toISOString().slice(0, 10), tz)!;
        const list = occurrences.filter((o) =>
          o.allDay ? o.start.slice(0, 10) <= d && o.end.slice(0, 10) > d : Date.parse(o.start) < next.getTime() && Date.parse(o.end) > start.getTime(),
        );
        return { d, num: zonedParts(start, tz).d, inMonth: zonedParts(start, tz).m === month, list };
      }),
    [days, occurrences, tz, month],
  );
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-7 gap-1">
        {NAMES.map((n) => (
          <span key={n} className="lbl text-center">
            {n}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((c) => (
          <div key={c.d} className={cn("flex min-h-[104px] min-w-0 flex-col gap-0.5 rounded-xl p-1.5", c.d === today ? "bg-[#1A1A19]" : "bg-inner/40", !c.inMonth && "opacity-50")}>
            <button
              onClick={() => onOpenDay(c.d)}
              className={cn("hover:text-text w-fit cursor-pointer rounded-full px-1.5 text-[12px]", c.d === today ? "bg-text text-ground" : "text-[#C9C6BE]")}
              aria-label={`Open ${c.d}`}
            >
              {c.num}
            </button>
            {c.list.slice(0, 3).map((o) => (
              <EventChip
                key={o.key}
                o={o}
                cal={calMap.get(o.calendarId)}
                calMap={calMap}
                dim={highlightCal != null && !o.sources.some((s) => s.calendarId === highlightCal)}
                selected={selectedKey === o.key}
                handlers={handlers}
                tz={tz}
              />
            ))}
            {c.list.length > 3 && (
              <button onClick={() => onOpenDay(c.d)} className="text-muted hover:text-text cursor-pointer px-1.5 text-left font-mono text-[10px]">
                +{c.list.length - 3} more
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
