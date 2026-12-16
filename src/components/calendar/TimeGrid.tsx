"use client";
// Day / week grid: fills the calendar card, hours scroll inside it under a sticky day header and
// all-day row; opens at the current time (or an hour before work starts), now-line with its time
// in the gutter; hours outside work hours are shaded and the gutter marks the work hours (click =
// settings). Optional second time zone, click-drag to create, drop tasks to time-block, drag
// events to move.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { hhmm, isoWeek, parseYmd, zonedParts } from "@/server/calendar/time";
import type { FreeSlot } from "@/server/calendar/pure";
import type { CalendarView, Occurrence, TaskBar } from "./types";
import { calendarName, dayMinuteToIso, formatRange, tint } from "./format";
import { MorePopover } from "./MorePopover";

export const HOUR_H = 48;
const SNAP = 15;
const DAY_NAMES = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Width of one side-by-side slot that still shows ~12 characters of a title:
 * 12 characters of 12 px Inter (~77 px) + "…" + padding, border and the gap to the next event.
 */
export const MIN_EVENT_W = 104;
/** Width of the "+n more" strip; the compact one ("+n") when the column is too narrow for the full one. */
const MORE_W = 40;
const MORE_W_COMPACT = 26;
/** All-day events shown per day before "+n more" (keeps the sticky all-day row short). */
const ALL_DAY_MAX = 2;

type Seg = {
  occ: Occurrence;
  top: number;
  height: number;
  col: number;
  cols: number;
  startsBefore: boolean;
  cluster: number;
};
/** Placed event: `x`/`w` are fractions of the usable width (column minus the "+n more" strip). */
type Placed = Seg & { slot: number; slots: number; reserve: number };
type More = { cluster: number; top: number; height: number; width: number; hidden: Occurrence[] };

export type GridHandlers = {
  onOpen: (o: Occurrence) => void;
  onCreate: (startIso: string, endIso: string) => void;
  onDropTask: (taskId: number, startIso: string) => void;
  onMoveTime: (o: Occurrence, startIso: string, endIso: string) => void;
  onHover: (o: Occurrence, el: HTMLElement) => void;
  onLeave: () => void;
};

export function TimeGrid({
  days,
  today,
  tz,
  secondTz,
  workHours,
  weekNumbers,
  occurrences,
  calendars,
  highlightCal,
  selectedKey,
  taskBars,
  freeSlots,
  onSlotClick,
  onSettings,
  handlers,
}: {
  days: string[];
  today: string;
  tz: string;
  secondTz: string | null;
  workHours: { days: number[]; start: number; end: number };
  weekNumbers: boolean;
  occurrences: Occurrence[];
  calendars: CalendarView[];
  highlightCal: number | null;
  selectedKey: string | null;
  taskBars: TaskBar[];
  freeSlots: FreeSlot[];
  onSlotClick: (s: FreeSlot) => void;
  onSettings: () => void;
  handlers: GridHandlers;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const calMap = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clock starts after hydration
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Open at the current time when today is shown and it's daytime (1.5 h of context above), else an
  // hour before work starts (at 01:00 the empty night is not what you came for). Once per range, so
  // the refresh every minute doesn't move what you're looking at.
  const scrolledFor = useRef<string | null>(null);
  const showsToday = days.includes(today);
  useEffect(() => {
    const el = scroller.current;
    const key = `${days[0]}:${days.length}`;
    if (!el || scrolledFor.current === key || (showsToday && !now)) return;
    scrolledFor.current = key;
    const p = now ? zonedParts(now, tz) : null;
    const nowM = p ? p.h * 60 + p.mi : null;
    const daytime = nowM != null && nowM >= workHours.start - 120 && nowM < 22 * 60;
    const startMin = showsToday && daytime && nowM != null ? nowM - 90 : workHours.start - 60;
    el.scrollTop = (Math.max(0, startMin) / 60) * HOUR_H;
  }, [days, showsToday, now, tz, workHours.start]);

  const dayInfo = useMemo(
    () =>
      days.map((d) => {
        const start = parseYmd(d, tz)!;
        const p = zonedParts(start, tz);
        const next = parseYmd(nextYmd(d), tz)!;
        return { ymd: d, start, end: next, weekday: p.weekday, num: p.d };
      }),
    [days, tz],
  );

  const [allDay, timed] = useMemo(() => {
    const a = occurrences.filter((o) => o.allDay || Date.parse(o.end) - Date.parse(o.start) >= 86400000);
    return [a, occurrences.filter((o) => !a.includes(o))];
  }, [occurrences]);

  const segsByDay = useMemo(
    () =>
      dayInfo.map((d) => {
        const list = timed
          .filter((o) => Date.parse(o.start) < d.end.getTime() && Date.parse(o.end) > d.start.getTime())
          .map((o) => {
            const s = Math.max(Date.parse(o.start), d.start.getTime());
            const e = Math.min(Date.parse(o.end), d.end.getTime());
            const top = ((s - d.start.getTime()) / 3600000) * HOUR_H;
            const height = Math.max(((e - s) / 3600000) * HOUR_H, 20);
            return {
              occ: o,
              top,
              height,
              col: 0,
              cols: 1,
              cluster: 0,
              startsBefore: Date.parse(o.start) < d.start.getTime(),
            } as Seg;
          });
        return layout(list);
      }),
    [dayInfo, timed],
  );

  // Width of one day column decides how many overlapping events fit side by side.
  const [colW, setColW] = useState<number | null>(null);
  const firstCol = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = firstCol.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setColW(el.clientWidth));
    ro.observe(el);
    setColW(el.clientWidth);
    return () => ro.disconnect();
  }, [days.length]);
  const placedByDay = useMemo(() => segsByDay.map((segs) => fit(segs, colW)), [segsByDay, colW]);
  const [more, setMore] = useState<{ day: number; m: More; rect: DOMRect } | null>(null);
  const [allDayMore, setAllDayMore] = useState<{ day: number; list: Occurrence[]; rect: DOMRect } | null>(null);

  const hours = Array.from({ length: 24 }, (_, h) => h);
  const nowMin = now ? zonedParts(now, tz).h * 60 + zonedParts(now, tz).mi : null;

  // ---- click-drag to create ----
  const [draft, setDraft] = useState<{ day: number; a: number; b: number } | null>(null);
  const dragRef = useRef<{ day: number; a: number; moved: boolean } | null>(null);
  const minuteAt = (e: React.PointerEvent | React.DragEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const m = ((e.clientY - r.top) / HOUR_H) * 60;
    return Math.max(0, Math.min(1440, Math.round(m / SNAP) * SNAP));
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>, day: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-event],[data-slot]")) return;
    const m = minuteAt(e, e.currentTarget);
    dragRef.current = { day, a: m, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft({ day, a: m, b: m + 30 });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const m = minuteAt(e, e.currentTarget);
    if (Math.abs(m - d.a) >= SNAP) d.moved = true;
    setDraft({ day: d.day, a: Math.min(d.a, m), b: Math.max(d.a + SNAP, m) });
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || !draft) return setDraft(null);
    const day = dayInfo[d.day].ymd;
    const a = d.moved ? draft.a : Math.floor(d.a / 30) * 30;
    const b = d.moved ? draft.b : a + 60;
    setDraft(null);
    handlers.onCreate(dayMinuteToIso(day, a, tz), dayMinuteToIso(day, Math.min(b, 1440), tz));
  };

  // ---- drop tasks / events onto the grid ----
  const [dropAt, setDropAt] = useState<{ day: number; m: number } | null>(null);
  const onDragOver = (e: React.DragEvent<HTMLDivElement>, day: number) => {
    if (!e.dataTransfer.types.includes("text/x-task-id") && !e.dataTransfer.types.includes("text/x-event-key")) return;
    e.preventDefault();
    setDropAt({ day, m: minuteAt(e, e.currentTarget) });
  };
  const onDrop = (e: React.DragEvent<HTMLDivElement>, day: number) => {
    e.preventDefault();
    setDropAt(null);
    const m = minuteAt(e, e.currentTarget);
    const iso = dayMinuteToIso(dayInfo[day].ymd, m, tz);
    const task = e.dataTransfer.getData("text/x-task-id");
    if (task) return handlers.onDropTask(Number(task), iso);
    const key = e.dataTransfer.getData("text/x-event-key");
    const occ = occurrences.find((o) => o.key === key);
    if (occ && !occ.allDay) {
      const offset = Number(e.dataTransfer.getData("text/x-grab-offset") || 0);
      const start = Date.parse(iso) - offset * 60000;
      const snapped = Math.round(start / (SNAP * 60000)) * SNAP * 60000;
      handlers.onMoveTime(
        occ,
        new Date(snapped).toISOString(),
        new Date(snapped + Date.parse(occ.end) - Date.parse(occ.start)).toISOString(),
      );
    }
  };

  const cols = `${secondTz ? "88px" : "48px"} repeat(${days.length}, minmax(0, 1fr))`;
  const wh = (weekday: number) => workHours.days.includes(weekday);

  const whLabel = `${fmtMin(workHours.start)}–${fmtMin(workHours.end)}`;
  const week = weekNumbers ? isoWeek(dayInfo[0].start, tz) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]"
        tabIndex={0}
        aria-label="Hours"
      >
        {/* Sticky: day header and all-day row stay on top while the hours scroll. */}
        <div className="bg-overlay sticky top-0 z-[8] flex flex-col gap-1 pb-1">
          <div className="grid gap-1" style={{ gridTemplateColumns: cols }}>
            <span
              className="text-faint num self-center text-[11px] leading-tight"
              title={[week != null ? `ISO week ${week}` : null, secondTz ? `Times: ${tz}, then ${secondTz}` : null].filter(Boolean).join(". ") || undefined}
            >
              {week != null && <span className="block">W{week}</span>}
              {secondTz && <span className="block truncate">{short(secondTz)}</span>}
            </span>
            {dayInfo.map((d) => {
              const isToday = d.ymd === today;
              return (
                <div
                  key={d.ymd}
                  className={cn("rounded-inner py-1.5 text-center text-[13px]", isToday ? "bg-accent-soft text-accent-text" : "text-muted")}
                  aria-current={isToday ? "date" : undefined}
                >
                  {DAY_NAMES[d.weekday]}{" "}
                  <span className={cn("num font-mono text-[15px]", isToday ? "text-accent-text" : "text-text-soft")}>{d.num}</span>
                </div>
              );
            })}
          </div>

          {allDay.length > 0 && (
            <div className="grid gap-1" style={{ gridTemplateColumns: cols }}>
              <span className="text-faint pt-0.5 text-[11px] leading-tight">All day</span>
              {dayInfo.map((d, di) => {
                const list = allDay.filter((o) => coversDay(o, d));
                const extra = list.length - ALL_DAY_MAX;
                return (
                  <div key={d.ymd} className="flex min-w-0 flex-col gap-1">
                    {list.slice(0, extra > 0 ? ALL_DAY_MAX - 1 : ALL_DAY_MAX).map((o) => (
                      <EventChip
                        key={o.key}
                        o={o}
                        cal={calMap.get(o.calendarId)}
                        calMap={calMap}
                        dim={highlightCal != null && !o.sources.some((s) => s.calendarId === highlightCal)}
                        selected={selectedKey === o.key}
                        handlers={handlers}
                        tz={tz}
                        compact
                      />
                    ))}
                    {extra > 0 && (
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setAllDayMore((cur) => (cur?.day === di ? null : { day: di, list, rect }));
                        }}
                        className="text-muted hover:text-text hover:bg-card-hover rounded-inner w-fit cursor-pointer px-1.5 py-0.5 text-left text-[11px] transition-colors duration-150"
                      >
                        +{extra + 1} more
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid gap-1" style={{ gridTemplateColumns: cols }}>
          <div className="relative" style={{ height: 24 * HOUR_H }}>
            {hours.map((h) => (
              <span
                key={h}
                className={cn(
                  "num absolute left-0 font-mono text-[11px] leading-none",
                  h * 60 >= workHours.start && h * 60 < workHours.end ? "text-muted" : "text-faint",
                )}
                style={{ top: h * HOUR_H - 5 }}
              >
                {h > 0 && `${String(h).padStart(2, "0")}:00`}
                {h > 0 && secondTz && (
                  <span className="text-faint block pt-0.5">{secondHour(dayInfo[0].start, h, tz, secondTz)}:00</span>
                )}
              </span>
            ))}
            {/* Work hours marker: explains the shading, opens the settings where they're changed. */}
            <button
              type="button"
              onClick={onSettings}
              aria-label={`Work hours ${whLabel}. Change in calendar settings`}
              title={`Work hours ${whLabel}. Hours outside them are shaded. Click to change.`}
              className="group absolute right-0 w-2 cursor-pointer"
              style={{ top: (workHours.start / 60) * HOUR_H, height: ((workHours.end - workHours.start) / 60) * HOUR_H }}
            >
              <span className="bg-border-strong group-hover:bg-text-soft absolute inset-y-0 right-0.5 w-0.5 rounded-full transition-colors duration-150" />
            </button>
            {showsToday && nowMin != null && (
              <span
                className="bg-accent text-accent-ink num rounded-chip pointer-events-none absolute left-0 z-[6] -translate-y-1/2 px-1 font-mono text-[10px] leading-[14px]"
                style={{ top: (nowMin / 60) * HOUR_H }}
              >
                {fmtMin(nowMin)}
              </span>
            )}
          </div>
          {dayInfo.map((d, di) => {
            const isToday = d.ymd === today;
            return (
              <div
                key={d.ymd}
                ref={di === 0 ? firstCol : undefined}
                className={cn("rounded-inner relative cursor-crosshair touch-none select-none", isToday && "bg-card-hover")}
                style={{
                  height: 24 * HOUR_H,
                  // Hour rules: 1px `line` every hour (a line pattern, not a visible gradient).
                  backgroundImage: `repeating-linear-gradient(to bottom, var(--color-line) 0 1px, transparent 1px ${HOUR_H}px)`,
                }}
                onPointerDown={(e) => onPointerDown(e, di)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => {
                  dragRef.current = null;
                  setDraft(null);
                }}
                onDragOver={(e) => onDragOver(e, di)}
                onDragLeave={() => setDropAt(null)}
                onDrop={(e) => onDrop(e, di)}
                aria-label={`${DAY_NAMES[d.weekday]} ${d.num}`}
              >
                {/* Outside work hours shaded (the gutter marker explains it) */}
                {wh(d.weekday) ? (
                  <>
                    <div
                      className="pointer-events-none absolute inset-x-0 top-0 rounded-t-inner bg-ground/60"
                      style={{ height: (workHours.start / 60) * HOUR_H }}
                    />
                    <div
                      className="pointer-events-none absolute inset-x-0 bottom-0 rounded-b-inner bg-ground/60"
                      style={{ top: (workHours.end / 60) * HOUR_H }}
                    />
                  </>
                ) : (
                  <div className="pointer-events-none rounded-inner bg-ground/60 absolute inset-0" />
                )}

                {/* Free slots from "Find time" */}
                {freeSlots
                  .filter((s) => Date.parse(s.gapStart) < d.end.getTime() && Date.parse(s.gapEnd) > d.start.getTime())
                  .map((s) => {
                    const a = Math.max(Date.parse(s.gapStart), d.start.getTime());
                    const b = Math.min(Date.parse(s.gapEnd), d.end.getTime());
                    return (
                      <button
                        key={s.gapStart}
                        data-slot
                        onClick={() => onSlotClick(s)}
                        className="border-ok/60 bg-ok-soft/60 hover:bg-ok-soft rounded-inner absolute inset-x-1 z-[1] cursor-pointer border border-dashed text-left transition-colors duration-150"
                        style={{
                          top: ((a - d.start.getTime()) / 3600000) * HOUR_H,
                          height: ((b - a) / 3600000) * HOUR_H,
                        }}
                        title={`Free ${hhmm(new Date(a), tz)}–${hhmm(new Date(b), tz)}, click to book ${hhmm(new Date(s.start), tz)}`}
                      >
                        <span className="text-ok px-2 text-[11px]">
                          Free <span className="num font-mono">{hhmm(new Date(s.start), tz)}</span>
                        </span>
                      </button>
                    );
                  })}

                {/* Task bars (tasks with a due time; not events) */}
                {taskBars
                  .filter((t) => Date.parse(t.dueAt) >= d.start.getTime() && Date.parse(t.dueAt) < d.end.getTime())
                  .map((t) => (
                    <div
                      key={t.id}
                      className="pointer-events-none absolute inset-x-1 z-[3] flex -translate-y-1/2 items-center gap-1"
                      style={{ top: ((Date.parse(t.dueAt) - d.start.getTime()) / 3600000) * HOUR_H }}
                      title={`Task due ${hhmm(new Date(t.dueAt), tz)}: ${t.title}`}
                    >
                      <span
                        data-slot
                        className="bg-inner border-border-strong text-text-soft rounded-chip pointer-events-auto flex min-w-0 items-center gap-1 border px-1.5 py-px text-[11px] leading-[1.3]"
                      >
                        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden className="text-muted shrink-0">
                          <rect
                            x="1.5"
                            y="1.5"
                            width="9"
                            height="9"
                            rx="2.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.2"
                          />
                        </svg>
                        <span className="sr-only">Task due: </span>
                        <span className="truncate">{t.title}</span>
                      </span>
                      <span className="bg-border-strong h-0.5 min-w-2 flex-1 rounded-full" />
                    </div>
                  ))}

                {placedByDay[di].placed.map((s) => (
                  <EventBlock
                    key={s.occ.key}
                    seg={s}
                    cal={calMap.get(s.occ.calendarId)}
                    calMap={calMap}
                    dim={highlightCal != null && !s.occ.sources.some((x) => x.calendarId === highlightCal)}
                    selected={selectedKey === s.occ.key}
                    handlers={handlers}
                    tz={tz}
                  />
                ))}
                {placedByDay[di].more.map((m) => (
                  <button
                    key={m.cluster}
                    data-slot
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={more?.day === di && more.m.cluster === m.cluster}
                    aria-label={`${m.hidden.length} more ${m.hidden.length === 1 ? "event" : "events"}: ${m.hidden.map((o) => o.title).join(", ")}`}
                    title={m.hidden.map((o) => `${formatRange(o.start, o.end, tz, false)} ${o.title}`).join("\n")}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setMore((cur) => (cur?.day === di && cur.m.cluster === m.cluster ? null : { day: di, m, rect }));
                    }}
                    className="bg-chip hover:bg-card-hover text-text-soft rounded-inner absolute right-0.5 z-[2] flex cursor-pointer flex-col items-center justify-start pt-1 text-[11px] leading-[1.25] font-medium transition-colors duration-150"
                    style={{ top: m.top + 1, height: Math.max(m.height - 3, 34), width: m.width - 4 }}
                  >
                    <span className="num">+{m.hidden.length}</span>
                    {m.width >= MORE_W && <span className="text-muted text-[10px] font-normal">more</span>}
                  </button>
                ))}

                {draft && draft.day === di && (
                  <div
                    className="border-accent bg-accent-soft/70 rounded-inner pointer-events-none absolute inset-x-1 z-[4] border px-2 py-1"
                    style={{ top: (draft.a / 60) * HOUR_H, height: ((draft.b - draft.a) / 60) * HOUR_H }}
                  >
                    <span className="text-accent-text num font-mono text-[10px]">
                      {fmtMin(draft.a)}–{fmtMin(draft.b)}
                    </span>
                  </div>
                )}
                {dropAt && dropAt.day === di && (
                  <div
                    className="bg-accent pointer-events-none absolute inset-x-0 z-[4] h-0.5"
                    style={{ top: (dropAt.m / 60) * HOUR_H }}
                  >
                    <span className="bg-accent text-accent-ink rounded-chip num absolute -top-2.5 left-1 px-1 font-mono text-[10px]">
                      {fmtMin(dropAt.m)}
                    </span>
                  </div>
                )}
                {isToday && nowMin != null && (
                  <div
                    className="bg-accent pointer-events-none absolute inset-x-0 z-[5] h-0.5"
                    style={{ top: (nowMin / 60) * HOUR_H }}
                    aria-hidden
                  >
                    <span className="bg-accent absolute -top-[3px] -left-1 h-2 w-2 rounded-full" />
                  </div>
                )}
                {!isToday && showsToday && nowMin != null && (
                  <div
                    className="bg-accent/30 pointer-events-none absolute inset-x-0 z-[1] h-px"
                    style={{ top: (nowMin / 60) * HOUR_H }}
                    aria-hidden
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
      {more && (
        <MorePopover
          anchor={more.rect}
          title={`${DAY_NAMES[dayInfo[more.day]?.weekday ?? 0]} ${dayInfo[more.day]?.num ?? ""}`}
          events={more.m.hidden}
          calendars={calendars}
          tz={tz}
          onOpen={(o) => (setMore(null), handlers.onOpen(o))}
          onClose={() => setMore(null)}
        />
      )}
      {allDayMore && (
        <MorePopover
          anchor={allDayMore.rect}
          title={`${DAY_NAMES[dayInfo[allDayMore.day]?.weekday ?? 0]} ${dayInfo[allDayMore.day]?.num ?? ""}, all day`}
          events={allDayMore.list}
          calendars={calendars}
          tz={tz}
          onOpen={(o) => (setAllDayMore(null), handlers.onOpen(o))}
          onClose={() => setAllDayMore(null)}
        />
      )}
    </div>
  );
}

function EventBlock({
  seg,
  cal,
  calMap,
  dim,
  selected,
  handlers,
  tz,
}: {
  seg: Placed;
  cal?: CalendarView;
  calMap: Map<number, CalendarView>;
  dim: boolean;
  selected: boolean;
  handlers: GridHandlers;
  tz: string;
}) {
  const o = seg.occ;
  const color = cal?.color ?? "var(--color-muted)";
  const conflict = o.conflictWith.length > 0;
  const blocker = o.busyBlockerOf != null;
  const declined = o.myResponse === "declined";
  // Usable width is the column minus the "+n more" strip when this cluster overflows.
  const usable = seg.reserve ? `(100% - ${seg.reserve}px)` : "100%";
  const twoLines = seg.height >= 64;
  return (
    <div
      data-event
      role="button"
      tabIndex={0}
      draggable={o.canWrite && !o.allDay}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-event-key", o.key);
        e.dataTransfer.setData("text/x-event-id", String(o.eventId));
        const r = e.currentTarget.getBoundingClientRect();
        e.dataTransfer.setData("text/x-grab-offset", String(Math.round(((e.clientY - r.top) / HOUR_H) * 60)));
        e.dataTransfer.effectAllowed = "move";
        handlers.onLeave();
      }}
      onClick={() => handlers.onOpen(o)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), handlers.onOpen(o))}
      onMouseEnter={(e) => handlers.onHover(o, e.currentTarget)}
      onMouseLeave={handlers.onLeave}
      title={o.title}
      onFocus={(e) => handlers.onHover(o, e.currentTarget)}
      onBlur={handlers.onLeave}
      aria-label={`${o.title}, ${formatRange(o.start, o.end, tz, false)}, ${cal?.fullName ?? ""}${conflict ? ", conflict" : ""}${!o.canWrite ? ", read-only" : ""}`}
      className={cn(
        "bg-inner hover:bg-card-hover rounded-inner absolute z-[2] box-border flex cursor-pointer flex-col gap-px overflow-hidden py-1 pr-1.5 pl-2 transition-[background-color,opacity] duration-200",
        dim && "opacity-35",
        selected && "bg-card-hover ring-accent ring-2",
        conflict && !selected && "outline-accent outline outline-[1.5px] -outline-offset-1",
        blocker && "border border-dashed",
        declined && "text-muted decoration-muted line-through",
      )}
      style={{
        top: seg.top + 1,
        height: seg.height - 3,
        left: `calc(${usable} * ${seg.slot / seg.slots} + 2px)`,
        width: `calc(${usable} * ${1 / seg.slots} - 4px)`,
        background: blocker ? "transparent" : tint(color, declined ? 0.05 : 0.12),
        borderColor: blocker ? color : undefined,
        borderLeft: blocker ? undefined : `3px solid ${color}`,
      }}
    >
      <span className="flex min-w-0 items-center gap-1 text-[12px] leading-[1.3] font-medium">
        <span className={cn("min-w-0 break-words", twoLines ? "line-clamp-2" : "truncate")}>{o.title}</span>
      </span>
      {seg.height > 34 && (
        <span className="text-muted truncate text-[11px]">
          <span className="num font-mono">{formatRange(o.start, o.end, tz, false)}</span>{" "}
          {o.syncState === "pending"
            ? "saving…"
            : o.syncState === "error"
              ? "not saved"
              : o.sources.length > 1
                ? o.sources.map((s) => calMap.get(s.calendarId)?.providerLabel).join(" + ")
                : cal ? calendarName(cal) : ""}
        </span>
      )}
      {seg.height > 52 && (o.sources.length > 1 || conflict) && (
        <span className="flex flex-wrap items-center gap-1">
          {o.sources.length > 1 &&
            o.sources.map((s) => (
              <span
                key={s.calendarId}
                title={calMap.get(s.calendarId)?.fullName}
                className="h-2 w-2 rounded-xs"
                style={{ background: calMap.get(s.calendarId)?.color }}
              />
            ))}
          {conflict && <span className="text-accent-text text-[11px]">Overlaps</span>}
        </span>
      )}
    </div>
  );
}

export function EventChip({
  o,
  cal,
  calMap,
  dim,
  selected,
  handlers,
  tz,
  compact,
}: {
  o: Occurrence;
  cal?: CalendarView;
  calMap: Map<number, CalendarView>;
  dim: boolean;
  selected: boolean;
  handlers: Pick<GridHandlers, "onOpen" | "onHover" | "onLeave">;
  tz: string;
  compact?: boolean;
}) {
  const color = cal?.color ?? "var(--color-muted)";
  return (
    <button
      data-event
      draggable={o.canWrite}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-event-key", o.key);
        e.dataTransfer.setData("text/x-event-id", String(o.eventId));
        handlers.onLeave();
      }}
      onClick={() => handlers.onOpen(o)}
      onMouseEnter={(e) => handlers.onHover(o, e.currentTarget)}
      onMouseLeave={handlers.onLeave}
      aria-label={`${o.title}${o.allDay ? ", all day" : `, ${hhmm(new Date(o.start), tz)}`}${o.canWrite ? "" : ", read-only"}`}
      className={cn(
        "hover:bg-card-hover rounded-inner flex w-full min-w-0 cursor-pointer items-center gap-1.5 px-1.5 py-0.5 text-left text-[11px] transition-[background-color,opacity] duration-200",
        dim && "opacity-35",
        selected && "ring-accent ring-1",
        o.conflictWith.length > 0 && "outline-accent outline outline-1",
        o.myResponse === "declined" && "text-muted line-through",
        o.allDay && "bg-inner",
      )}
      style={o.allDay ? { borderLeft: `3px solid ${color}`, background: tint(color, 0.12) } : undefined}
    >
      {!o.allDay && <span className="rounded-xs h-2 w-2 shrink-0" style={{ background: color }} />}
      {!compact && !o.allDay && (
        <span className="text-muted shrink-0 font-mono text-[10px]">{hhmm(new Date(o.start), tz)}</span>
      )}
      <span className="min-w-0 truncate" title={o.title}>
        {o.title}
      </span>
      {o.sources.length > 1 && (
        <span
          className="text-muted shrink-0 text-[10px]"
          title={`In ${o.sources.map((s) => calMap.get(s.calendarId)?.fullName).join(" and ")}`}
        >
          ×{o.sources.length}
        </span>
      )}
    </button>
  );
}

export function Lock({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="10"
      height="10"
      aria-label="Read-only"
      role="img"
      className={cn("shrink-0", className)}
    >
      <path
        fill="currentColor"
        d="M4 7V5a4 4 0 1 1 8 0v2h.5A1.5 1.5 0 0 1 14 8.5v5A1.5 1.5 0 0 1 12.5 15h-9A1.5 1.5 0 0 1 2 13.5v-5A1.5 1.5 0 0 1 3.5 7H4Zm2 0h4V5a2 2 0 1 0-4 0v2Z"
      />
    </svg>
  );
}

/** Overlapping events share the column width. */
function layout(segs: Seg[]): Seg[] {
  segs.sort((a, b) => a.top - b.top || b.height - a.height);
  let cluster: Seg[] = [];
  let clusterEnd = -1;
  let id = 0;
  const flush = () => {
    id++;
    const colsEnd: number[] = [];
    for (const s of cluster) {
      let c = colsEnd.findIndex((end) => end <= s.top + 0.5);
      if (c === -1) c = colsEnd.length;
      colsEnd[c] = s.top + s.height;
      s.col = c;
    }
    for (const s of cluster) {
      s.cols = colsEnd.length;
      s.cluster = id;
    }
    cluster = [];
  };
  for (const s of segs) {
    if (cluster.length && s.top >= clusterEnd) flush();
    cluster.push(s);
    clusterEnd = Math.max(clusterEnd, s.top + s.height);
  }
  if (cluster.length) flush();
  return segs;
}

/**
 * Fit overlapping events into the measured column width: as many side-by-side slots as keep
 * MIN_EVENT_W each; events in columns beyond that go into a "+n more" strip (ux-rules 5.5).
 */
function fit(segs: Seg[], colW: number | null): { placed: Placed[]; more: More[] } {
  const placed: Placed[] = [];
  const more: More[] = [];
  const clusters = new Map<number, Seg[]>();
  for (const s of segs) clusters.set(s.cluster, [...(clusters.get(s.cluster) ?? []), s]);
  for (const [id, list] of clusters) {
    const cols = list[0].cols;
    const fits = colW == null ? cols : Math.max(1, Math.floor(colW / MIN_EVENT_W));
    if (cols <= fits) {
      for (const s of list) placed.push({ ...s, slot: s.col, slots: cols, reserve: 0 });
      continue;
    }
    const w = colW ?? 0;
    const reserve = w - MORE_W >= MIN_EVENT_W ? MORE_W : MORE_W_COMPACT;
    const slots = Math.max(1, Math.floor((w - reserve) / MIN_EVENT_W));
    const hidden = list.filter((s) => s.col >= slots);
    for (const s of list) if (s.col < slots) placed.push({ ...s, slot: s.col, slots, reserve });
    const top = Math.min(...hidden.map((s) => s.top));
    const bottom = Math.max(...hidden.map((s) => s.top + s.height));
    more.push({
      cluster: id,
      top,
      height: bottom - top,
      width: reserve,
      hidden: hidden.sort((a, b) => a.top - b.top).map((s) => s.occ),
    });
  }
  return { placed, more };
}

function coversDay(o: Occurrence, d: { ymd: string; start: Date; end: Date }) {
  if (o.allDay) return o.start.slice(0, 10) <= d.ymd && o.end.slice(0, 10) > d.ymd;
  return Date.parse(o.start) < d.end.getTime() && Date.parse(o.end) > d.start.getTime();
}

function nextYmd(d: string) {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd + 1)).toISOString().slice(0, 10);
}

const fmtMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function short(tz: string) {
  return tz.split("/").pop()!.replace(/_/g, " ").slice(0, 8);
}

function secondHour(dayStart: Date, h: number, tz: string, second: string) {
  const at = new Date(dayStart.getTime() + h * 3600000);
  void tz;
  return String(zonedParts(at, second).h).padStart(2, "0");
}
