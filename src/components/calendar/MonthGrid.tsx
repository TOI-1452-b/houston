"use client";
// Month view: 6 weeks that fill the calendar card; each day shows as many events as fit its
// height, "+n more" opens the day.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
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
  // Events per cell from the measured cell height: padding (12) + day number (19 + 2 gap) = 33,
  // 23 px per event line (21 + 2 gap); "+n more" sits in the day-number row, so it costs no line.
  const gridRef = useRef<HTMLDivElement>(null);
  const [cellH, setCellH] = useState(126);
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      const rows = Math.ceil(days.length / 7);
      setCellH((el.clientHeight - (rows - 1) * 4) / rows);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [days.length]);
  const dayLabel = (d: string) =>
    new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(
      new Date(`${d}T12:00:00Z`),
    );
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
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="grid shrink-0 grid-cols-7 gap-1">
        {NAMES.map((n) => (
          <span key={n} className="text-muted py-1 text-center text-[13px]">
            {n}
          </span>
        ))}
      </div>
      <div
        ref={gridRef}
        className="grid min-h-[240px] flex-1 grid-cols-7 gap-1"
        style={{ gridTemplateRows: `repeat(${Math.ceil(days.length / 7)}, minmax(0, 1fr))` }}
      >
        {cells.map((c) => {
          const show =
            33 + c.list.length * 23 - 2 <= cellH ? c.list.length : Math.max(0, Math.floor((cellH - 31) / 23));
          return (
          <div key={c.d} className={cn("rounded-inner flex min-h-0 min-w-0 flex-col gap-0.5 overflow-hidden border p-1.5", c.d === today ? "bg-card-hover border-accent/45" : "border-line", !c.inMonth && "opacity-50")}>
            <span className="flex shrink-0 items-center justify-between gap-1">
              <button
                onClick={() => onOpenDay(c.d)}
                className={cn("num rounded-chip w-fit cursor-pointer px-1.5 font-mono text-[12px]", c.d === today ? "bg-accent-soft text-accent-text" : "text-text-soft hover:text-text")}
                aria-label={`Open ${dayLabel(c.d)} in day view`}
                title="Open this day"
              >
                {c.num}
              </button>
              {c.list.length > show && (
                <button
                  onClick={() => onOpenDay(c.d)}
                  className="text-muted hover:text-text cursor-pointer truncate px-1 text-[11px]"
                  title={c.list.slice(show).map((o) => o.title).join("\n")}
                >
                  +{c.list.length - show} more
                </button>
              )}
            </span>
            {c.list.slice(0, show).map((o) => (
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
          </div>
          );
        })}
      </div>
    </div>
  );
}
