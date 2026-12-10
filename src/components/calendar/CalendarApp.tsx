"use client";
// Calendar page client: calendars card + grid card, "Show" menu, filter field, hover card, side panel,
// find free time, tasks drawer, settings dialog, keyboard shortcuts. Both cards fill the content
// area (Page full): only the grid and the calendar list scroll, never the page (VITA-118/146).
// All writes go through server actions → engine outbox.
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { ScrollArea } from "@/components/ui/layout";
import { PillButton, Segmented } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/controls";
import { DateText } from "@/components/ui/date";
import { Menu } from "./Menu";
import { parseYmd, ymd, zonedParts } from "@/server/calendar/time";
import type { FreeSlot } from "@/server/calendar/pure";
import {
  blockTaskAction,
  disconnectAction,
  findTimeAction,
  moveEventAction,
  syncNowAction,
  updateCalendarAction,
  updateEventAction,
} from "@/app/(app)/calendar/actions";
import type { CalendarPageData, CalendarView, HiddenKind, Occurrence } from "./types";
import { TimeGrid, type GridHandlers } from "./TimeGrid";
import { MonthGrid } from "./MonthGrid";
import { HoverCard } from "./HoverCard";
import { EventPanel, type PanelState } from "./EventPanel";
import { CalendarsCard } from "./CalendarsCard";
import { ConnectDialog } from "./ConnectDialog";
import { CalendarSettings } from "./SettingsCards";
import { calendarHref, shiftDate } from "./nav";
import { calendarName, formatNextFree } from "./format";

/** Which "Show" kind an event belongs to (each event has exactly one). */
function kindOf(o: Occurrence): "meetings" | "focus" | "allday" | "other" {
  if (o.allDay || Date.parse(o.end) - Date.parse(o.start) >= 86400000) return "allday";
  if (o.attendeeCount > 0) return "meetings";
  if (/^focus\b/i.test(o.title)) return "focus";
  return "other";
}

export function CalendarApp({ data }: { data: CalendarPageData }) {
  const router = useRouter();
  const { tz } = data;
  const [, startT] = useTransition();
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "error" } | null>(() =>
    data.flash.error
      ? { msg: data.flash.error, tone: "error" }
      : data.flash.connected
        ? {
            msg: `${data.flash.connected[0].toUpperCase()}${data.flash.connected.slice(1)} connected. Syncing…`,
            tone: "ok",
          }
        : null,
  );
  const notify = useCallback((msg: string, tone: "ok" | "error" = "ok") => setToast({ msg, tone }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);
  const refresh = useCallback(() => router.refresh(), [router]);

  // Optimistic calendar settings (color, alias, visibility): grid, legend update at once.
  const [calPatch, setCalPatch] = useState<Record<number, Partial<CalendarView>>>({});
  const calendars = useMemo(
    () =>
      data.calendars.map((c) => {
        const p = calPatch[c.id];
        if (!p) return c;
        const n = { ...c, ...p };
        n.displayName = n.alias || n.name;
        n.fullName = `${n.providerLabel} · ${n.displayName}`;
        return n;
      }),
    [data.calendars, calPatch],
  );

  const [hoverCal, setHoverCal] = useState<number | null>(null);
  const [solo, setSolo] = useState<number | null>(null);
  // Hidden event kinds live in the URL (?hide=) so a reload or a shared link keeps the view.
  const [hidden, setHidden] = useState<Set<HiddenKind>>(() => new Set(data.hidden));
  const setHiddenKinds = (next: Set<HiddenKind>) => {
    setHidden(next);
    const url = new URL(window.location.href);
    if (next.size) url.searchParams.set("hide", [...next].join(","));
    else url.searchParams.delete("hide");
    window.history.replaceState(window.history.state, "", url);
  };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<PanelState | null>(() => {
    if (!data.openNew) return null;
    const s = Math.ceil(Date.now() / 1800000) * 1800000;
    return { mode: "new", start: new Date(s).toISOString(), end: new Date(s + 3600000).toISOString() };
  });
  const [connect, setConnect] = useState<{
    reconnect?: { accountId: number; provider: CalendarView["provider"]; label: string; accountName?: string | null };
  } | null>(data.openConnect ? {} : null);
  const [syncing, setSyncing] = useState<number | null>(null);
  const [find, setFind] = useState<{
    open: boolean;
    duration: number;
    range: "today" | "week";
    workOnly: boolean;
    slots: FreeSlot[];
    searching: boolean;
  }>({
    open: !!data.findDuration,
    duration: data.findDuration ?? 60,
    range: "week",
    workOnly: true,
    slots: [],
    searching: false,
  });
  const [drawer, setDrawer] = useState(false);

  const visibleIds = useMemo(
    () => new Set(calendars.filter((c) => c.enabled && c.visible && (solo == null || c.id === solo)).map((c) => c.id)),
    [calendars, solo],
  );

  const occurrences = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.occurrences.filter((o) => {
      if (!o.sources.some((s) => visibleIds.has(s.calendarId))) return false;
      if (hidden.has("declined") && o.myResponse === "declined") return false;
      if (hidden.has("blockers") && o.busyBlockerOf != null) return false;
      if (hidden.has(kindOf(o))) return false;
      if (q && !`${o.title} ${o.location ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data.occurrences, visibleIds, hidden, query]);

  // Open ?event= deep link once.
  const openedDeep = useRef(false);
  useEffect(() => {
    if (openedDeep.current || !data.openEventId) return;
    const o = data.occurrences.find((x) => x.sources.some((s) => s.eventId === data.openEventId));
    if (o) {
      openedDeep.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- deep link opens the panel after load
      setPanel({ mode: "view", occ: o });
    }
  }, [data.openEventId, data.occurrences]);

  // Keep the open panel in sync with refreshed data ("saving…" → synced).
  useEffect(() => {
    if (panel?.mode !== "view") return;
    const fresh =
      data.occurrences.find((o) => o.key === panel.occ.key) ??
      data.occurrences.find((o) => o.eventId === panel.occ.eventId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync panel with server data
    if (fresh && fresh !== panel.occ) setPanel({ mode: "view", occ: fresh });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.occurrences]);

  // While writes are pending, refresh until the outbox finished; otherwise pick up worker syncs every minute.
  const anyPending = data.occurrences.some((o) => o.syncState === "pending");
  useEffect(() => {
    const t = setInterval(refresh, anyPending ? 2000 : 60_000);
    return () => clearInterval(t);
  }, [anyPending, refresh]);

  // Keyboard navigation loads the next range on the server: the grid dims while it does.
  const [navPending, startNav] = useTransition();
  const go = useCallback(
    (view: CalendarPageData["view"], date: string) =>
      startNav(() => router.push(calendarHref(view, date), { scroll: false })),
    [router],
  );

  const openNew = useCallback(
    (start?: string, end?: string, title?: string) => {
      const now = new Date();
      const base = start ? new Date(start) : new Date(Math.ceil(now.getTime() / 1800000) * 1800000);
      if (!start && data.date !== data.today) {
        const d = parseYmd(data.date, tz)!;
        base.setTime(d.getTime() + 9 * 3600000);
      }
      setPanel({
        mode: "new",
        start: base.toISOString(),
        end: end ?? new Date(base.getTime() + 3600000).toISOString(),
        title,
      });
    },
    [data.date, data.today, tz],
  );

  useEffect(() => {
    const h = () => openNew();
    window.addEventListener("calendar:new", h);
    return () => window.removeEventListener("calendar:new", h);
  }, [openNew]);

  // Keyboard: T today, D / W / M view, ← → prev / next, N new, / search, Esc close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        t?.closest("input,textarea,select,[contenteditable=true]") ||
        document.querySelector("[aria-modal=true]")
      )
        return;
      const k = e.key;
      if (k === "t" || k === "T") go(data.view, data.today);
      else if (k === "d" || k === "D") go("day", data.date);
      else if (k === "w" || k === "W") go("week", data.date);
      else if (k === "m" || k === "M") go("month", data.date);
      else if (k === "ArrowLeft") go(data.view, shiftDate(data.view, data.date, -1));
      else if (k === "ArrowRight") go(data.view, shiftDate(data.view, data.date, 1));
      else if (k === "n" || k === "N") openNew();
      else if (k === "/") searchRef.current?.focus();
      else if (k === "Escape") {
        setPanel(null);
        setFind((f) => ({ ...f, open: false, slots: [] }));
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [data.view, data.date, data.today, go, openNew]);

  // Hover card with 300 ms delay.
  const [hover, setHover] = useState<{ occ: Occurrence; rect: DOMRect } | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHover = () => hoverTimer.current && clearTimeout(hoverTimer.current);
  const handlers: GridHandlers = {
    onOpen: (o) => (clearHover(), setHover(null), setPanel({ mode: "view", occ: o })),
    onCreate: (s, e) => openNew(s, e),
    onHover: (o, el) => {
      clearHover();
      hoverTimer.current = setTimeout(() => setHover({ occ: o, rect: el.getBoundingClientRect() }), 300);
    },
    onLeave: () => {
      clearHover();
      hoverTimer.current = setTimeout(() => setHover(null), 120);
    },
    onDropTask: (taskId, start) =>
      startT(async () => {
        const r = await blockTaskAction(taskId, start);
        if (!r.ok) return notify(r.error, "error");
        notify("Focus block created");
        refresh();
      }),
    onMoveTime: (o, start, end) => {
      if (!o.canWrite) return notify("This calendar is read-only.", "error");
      startT(async () => {
        const r = await updateEventAction(o.eventId, {
          start,
          end,
          occurrenceStart: o.recurring ? o.start : undefined,
        });
        if (!r.ok) return notify(r.error, "error");
        notify(o.recurring ? "Series moved" : "Moved");
        refresh();
      });
    },
  };

  const patchCalendar = (id: number, patch: Parameters<typeof updateCalendarAction>[1]) => {
    setCalPatch((p) => ({ ...p, [id]: { ...p[id], ...patch } as Partial<CalendarView> }));
    startT(async () => {
      const r = await updateCalendarAction(id, patch);
      if (!r.ok) {
        setCalPatch((p) => ({ ...p, [id]: {} }));
        return notify(r.error, "error");
      }
      refresh();
    });
  };

  const dropEventOnCalendar = (eventId: number, calendarId: number) => {
    const occ = data.occurrences.find((o) => o.eventId === eventId);
    if (!occ || occ.calendarId === calendarId) return;
    if (!occ.canWrite) return notify("Read-only events can't be moved.", "error");
    if (occ.attendeeCount > 0) {
      // Attendees are informed only after confirmation: open the panel's move dialog.
      setPanel({ mode: "view", occ });
      return notify("This event has attendees. Pick the calendar in the panel to confirm.");
    }
    startT(async () => {
      const r = await moveEventAction(eventId, calendarId, false);
      if (!r.ok) return notify(r.error, "error");
      notify(`Moved to ${calendars.find((c) => c.id === calendarId)?.fullName}`);
      refresh();
    });
  };

  const runFind = (dur = find.duration, range = find.range, workOnly = find.workOnly) => {
    setFind((f) => ({ ...f, open: true, duration: dur, range, workOnly, searching: true }));
    const now = new Date();
    const from =
      range === "today"
        ? now
        : new Date(Math.max(now.getTime(), Date.parse(data.view === "week" ? data.from : weekStartIso(data.date, tz))));
    const to =
      range === "today"
        ? new Date(parseYmd(ymd(now, tz), tz)!.getTime() + 86400000 + 3600000)
        : new Date(Date.parse(data.view === "week" ? data.to : weekStartIso(data.date, tz)) + 7 * 86400000);
    startT(async () => {
      const r = await findTimeAction({
        durationMin: dur,
        from: from.toISOString(),
        to: to.toISOString(),
        workHoursOnly: workOnly,
      });
      if (!r.ok) {
        setFind((f) => ({ ...f, searching: false }));
        return notify(r.error, "error");
      }
      setFind({ open: true, duration: dur, range, workOnly, slots: r.data ?? [], searching: false });
      if (range === "week" && data.view === "day") go("week", data.date);
    });
  };
  const autoFind = useRef(false);
  useEffect(() => {
    if (autoFind.current || !data.findDuration) return;
    autoFind.current = true;
    runFind(data.findDuration, "week", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.findDuration]);

  const d0 = parseYmd(data.days[0], tz)!;
  // Year only outside the current year (ux-rules 3.8); the month title always names it.
  const otherYear = data.days.some((d) => d.slice(0, 4) !== data.today.slice(0, 4));
  const title =
    data.view === "month"
      ? new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: tz }).format(
          parseYmd(data.date, tz)!,
        )
      : data.view === "day"
        ? new Intl.DateTimeFormat("en-GB", {
            weekday: "long",
            day: "numeric",
            month: "long",
            ...(otherYear ? { year: "numeric" as const } : {}),
            timeZone: tz,
          }).format(d0)
        : weekTitle(data.days, tz, otherYear);
  const conflictCount = new Set(
    data.conflicts.flatMap((c) => [c.a, c.b]).filter((k) => occurrences.some((o) => o.key === k)),
  ).size;
  const soloCal = solo != null ? calendars.find((c) => c.id === solo) : null;
  const toggleFind = () => (find.open ? setFind((f) => ({ ...f, open: false, slots: [] })) : runFind());

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row md:gap-4">
        <CalendarsCard
          calendars={calendars}
          palette={data.palette}
          solo={solo}
          syncing={syncing}
          onHover={setHoverCal}
          onToggle={(c) => {
            if (solo != null) return setSolo(null);
            patchCalendar(c.id, { visible: !c.visible });
          }}
          onSolo={(id) => setSolo((s) => (s === id ? null : id))}
          onPatch={patchCalendar}
          onSyncNow={(accountId) => {
            setSyncing(accountId);
            startT(async () => {
              const r = await syncNowAction(accountId);
              setSyncing(null);
              if (!r.ok) return notify(r.error, "error");
              notify("Synced");
              refresh();
            });
          }}
          onReconnect={(c) =>
            setConnect({ reconnect: { accountId: c.accountId, provider: c.provider, label: c.accountLabel, accountName: c.accountName } })
          }
          onDisconnect={(c) => {
            if (
              !confirm(
                `Disconnect ${c.accountLabel}? Its calendars and events are removed from the dashboard (nothing is deleted at ${c.providerLabel}).`,
              )
            )
              return;
            startT(async () => {
              const r = await disconnectAction(c.accountId);
              if (!r.ok) return notify(r.error, "error");
              notify("Disconnected");
              refresh();
            });
          }}
          onConnect={() => setConnect({})}
          onSettings={() => setSettingsOpen(true)}
          onDropEvent={dropEventOnCalendar}
        />

        <section
          aria-label={title}
          aria-busy={navPending}
          className="bg-card border-border flex min-h-0 min-w-0 flex-1 flex-col gap-3 rounded-[24px] border px-3 pt-4 pb-3 sm:px-4"
        >
          {/* One header row: what is shown (range, overlaps) left, the tools right. Never wraps inside a group. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
            <div className="flex min-w-0 items-baseline gap-x-3">
              <h2 className="m-0 truncate text-[17px] font-normal">{title}</h2>
              {conflictCount > 0 && (
                <span
                  role="status"
                  className="text-accent inline-flex shrink-0 items-center gap-1.5 text-[13px]"
                  title="Events outlined in orange overlap another event"
                >
                  <span aria-hidden className="bg-accent h-1.5 w-1.5 rounded-full" />
                  {conflictCount} {conflictCount === 1 ? "overlapping event" : "overlapping events"}
                </span>
              )}
            </div>
            <div className="flex min-w-0 flex-[1_0_240px] items-center justify-end gap-1.5 md:flex-none">
              <label className="relative min-w-0 flex-1 md:flex-none" title="Shows only events whose title or place contains this text. Shortcut: /">
                <span className="sr-only">Filter events in this {data.view}</span>
                <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden className="text-muted pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
                  <path d="M2 4h12M4.5 8h7M7 12h2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                <input
                  ref={searchRef}
                  type="search"
                  name="calendar-filter"
                  autoComplete="off"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && (setQuery(""), e.currentTarget.blur())}
                  placeholder={`Filter this ${data.view}…`}
                  className="bg-inner border-line h-8 w-full rounded-full border pr-3 pl-8 text-[13px] outline-none focus-visible:border-[#34342F] md:w-[170px]"
                />
              </label>
              <ShowMenu hidden={hidden} onChange={setHiddenKinds} />
              <PillButton
                size="sm"
                variant={find.open ? "primary" : "soft"}
                aria-pressed={find.open}
                aria-expanded={find.open}
                title="Mark free slots in the grid; click one to book it"
                onClick={toggleFind}
                className="shrink-0"
              >
                Find free time
              </PillButton>
              <span className="hidden md:contents">
                <PillButton
                  size="sm"
                  variant={drawer ? "primary" : "soft"}
                  aria-pressed={drawer}
                  aria-expanded={drawer}
                  title="Show your open tasks to drag into the calendar"
                  onClick={() => setDrawer((d) => !d)}
                  className="shrink-0"
                >
                  Plan tasks
                </PillButton>
              </span>
            </div>
          </div>

          {soloCal && (
            <p role="status" className="text-muted m-0 flex items-center gap-2 px-1 text-[13px]">
              <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: soloCal.color }} aria-hidden />
              Showing only {calendarName(soloCal)}.
              <button onClick={() => setSolo(null)} className="text-text cursor-pointer underline-offset-2 hover:underline">
                Show all calendars
              </button>
            </p>
          )}

          {find.open && (
            <div className="bg-inner flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3 py-2 text-[13px]">
              <Segmented
                label="Length"
                options={[
                  { value: "30", label: "30 min" },
                  { value: "60", label: "1 h" },
                  { value: "120", label: "2 h" },
                ]}
                value={String(find.duration)}
                onChange={(v) => runFind(Number(v))}
              />
              <Segmented
                label="When"
                options={[
                  { value: "today", label: "Today" },
                  { value: "week", label: "This week" },
                ]}
                value={find.range}
                onChange={(v) => runFind(undefined, v as "today" | "week")}
              />
              <Toggle
                checked={find.workOnly}
                onChange={(v) => runFind(undefined, undefined, v)}
                label={<span className="text-[13px]">Work hours only</span>}
                className="items-center gap-2"
              />
              <span role="status" className="text-muted min-w-0 flex-1 text-[12px]">
                {find.searching
                  ? "Searching all calendars…"
                  : find.slots.length > 0
                    ? `${find.slots.length} free ${find.slots.length === 1 ? "slot" : "slots"} marked in green. Click one to book it.`
                    : `No free ${find.duration < 60 ? `${find.duration} min` : `${find.duration / 60} h`} slot ${find.range === "today" ? "left today" : "this week"}.`}
              </span>
              <button
                type="button"
                onClick={() => setFind((f) => ({ ...f, open: false, slots: [] }))}
                className="text-muted hover:text-text cursor-pointer text-[13px] underline-offset-2 hover:underline"
              >
                Done
              </button>
            </div>
          )}

          <div className={cn("flex min-h-0 flex-1 gap-3 transition-opacity", navPending && "opacity-60")}>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {data.view === "month" ? (
                <MonthGrid
                  days={data.days}
                  month={zonedParts(parseYmd(data.date, tz)!, tz).m}
                  today={data.today}
                  tz={tz}
                  occurrences={occurrences}
                  calendars={calendars}
                  highlightCal={hoverCal}
                  selectedKey={panel?.mode === "view" ? panel.occ.key : null}
                  handlers={handlers}
                  onOpenDay={(d) => go("day", d)}
                />
              ) : (
                <TimeGrid
                  days={data.days}
                  today={data.today}
                  tz={tz}
                  secondTz={data.prefs.secondTz}
                  workHours={data.prefs.workHours}
                  weekNumbers={data.prefs.weekNumbers}
                  occurrences={occurrences}
                  calendars={calendars}
                  highlightCal={hoverCal}
                  selectedKey={panel?.mode === "view" ? panel.occ.key : null}
                  taskBars={data.taskBars}
                  freeSlots={find.open ? find.slots : []}
                  onSlotClick={(s) => openNew(s.start, s.end)}
                  onSettings={() => setSettingsOpen(true)}
                  handlers={handlers}
                />
              )}
            </div>
            {drawer && (
              <aside aria-label="Open tasks" className="bg-inner hidden w-[232px] shrink-0 flex-col gap-2 rounded-2xl p-3 md:flex">
                <div className="flex flex-col gap-0.5 px-1">
                  <h3 className="m-0 text-[13px] font-medium">Open tasks</h3>
                  <p className="text-muted m-0 text-[12px] leading-snug">Drag one into the grid to block time for it.</p>
                </div>
                <ScrollArea label="Open tasks" className="flex min-h-0 flex-1 flex-col gap-1.5">
                  {data.openTasks.map((t) => (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/x-task-id", String(t.id));
                        e.dataTransfer.effectAllowed = "copy";
                      }}
                      className="bg-card hover:bg-card-hover flex cursor-grab flex-col gap-0.5 rounded-xl px-2.5 py-2 text-[12px] active:cursor-grabbing"
                      title={t.title}
                    >
                      <span className="line-clamp-2">{t.title}</span>
                      <span className="text-muted flex items-center justify-between gap-2 text-[11px]">
                        {t.dueAt ? (
                          <span>
                            Due <DateText value={t.dueAt} />
                          </span>
                        ) : (
                          "No due date"
                        )}
                        {t.linkedEventId ? (
                          <span className="text-ok">In calendar</span>
                        ) : (
                          <button
                            title="Book the next free hour for this task"
                            onClick={() =>
                              startT(async () => {
                                const r = await blockTaskAction(t.id, null);
                                if (!r.ok) return notify(r.error, "error");
                                notify(`Booked ${formatNextFree(r.data!.start, tz)}`);
                                refresh();
                              })
                            }
                            className="hover:text-text cursor-pointer underline-offset-2 hover:underline"
                          >
                            Book next free hour
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                  {!data.openTasks.length && (
                    <p className="text-muted m-0 px-1 text-[12px]">No open tasks. Tasks you add in Projects show up here.</p>
                  )}
                </ScrollArea>
              </aside>
            )}
          </div>
        </section>
      </div>

      {settingsOpen && (
        <CalendarSettings
          calendars={calendars}
          targetRules={data.targetRules}
          blockerRules={data.blockerRules}
          prefs={data.prefs}
          notify={notify}
          onPatch={patchCalendar}
          onSaved={refresh}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {hover && !panel && (
        <HoverCard
          occ={hover.occ}
          anchor={hover.rect}
          calendars={calendars}
          tz={tz}
          onEnter={clearHover}
          onLeave={() => setHover(null)}
        />
      )}
      {panel && (
        <EventPanel
          state={panel}
          calendars={calendars}
          occurrences={data.occurrences}
          tz={tz}
          targetRules={data.targetRules}
          onClose={() => setPanel(null)}
          onOpen={(o) => setPanel({ mode: "view", occ: o })}
          onSaved={() => {
            if (panel.mode === "new") setPanel(null);
            refresh();
          }}
          notify={notify}
        />
      )}
      <ConnectDialog
        open={!!connect}
        onClose={() => setConnect(null)}
        ready={data.connectReady}
        active={data.activeModules}
        reconnect={connect?.reconnect}
      />
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full px-4 py-2 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,.45)]",
            toast.tone === "error" ? "bg-[#3A201A] text-accent" : "bg-text text-ground",
          )}
        >
          {toast.msg}
        </div>
      )}
    </>
  );
}

function weekTitle(days: string[], tz: string, withYear: boolean) {
  const a = parseYmd(days[0], tz)!;
  const b = parseYmd(days[days.length - 1], tz)!;
  const pa = zonedParts(a, tz);
  const pb = zonedParts(b, tz);
  const month = (d: Date) => new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: tz }).format(d);
  const y = (n: number) => (withYear ? ` ${n}` : "");
  if (pa.m === pb.m) return `${pa.d}–${pb.d} ${month(b)}${y(pb.y)}`;
  if (pa.y !== pb.y) return `${pa.d} ${month(a)}${y(pa.y)} – ${pb.d} ${month(b)}${y(pb.y)}`;
  return `${pa.d} ${month(a)} – ${pb.d} ${month(b)}${y(pb.y)}`;
}

function weekStartIso(date: string, tz: string) {
  const d = parseYmd(date, tz)!;
  const p = zonedParts(d, tz);
  return new Date(d.getTime() - (p.weekday - 1) * 86400000).toISOString();
}

const SHOW_OPTIONS: { kind: HiddenKind; label: string; description?: string }[] = [
  { kind: "meetings", label: "Meetings", description: "Events with other people" },
  { kind: "focus", label: "Focus blocks", description: "Titles starting with \u201cFocus\u201d" },
  { kind: "allday", label: "All-day events" },
  { kind: "other", label: "Other events" },
  { kind: "declined", label: "Declined invitations" },
  { kind: "blockers", label: "Busy blockers", description: "Copies that keep your other calendars busy" },
];

/**
 * "Show" menu: one switch per kind of event, all on by default (replaces the Meetings / Focus /
 * All-day chips, which filtered to "only these" without looking selected, and the separate
 * "Display" menu). The trigger says how many kinds are hidden.
 */
function ShowMenu({ hidden, onChange }: { hidden: Set<HiddenKind>; onChange: (next: Set<HiddenKind>) => void }) {
  const n = hidden.size;
  return (
    <Menu
      label={n ? `Show: ${n} ${n === 1 ? "kind" : "kinds"} of events hidden` : "Show: all events"}
      trigger={
        <span className="inline-flex items-center gap-1.5">
          Show
          {n > 0 && <span className="num text-[12px]">({n} hidden)</span>}
        </span>
      }
      triggerClassName={cn(
        "h-8 shrink-0 rounded-full px-3 text-[13px] whitespace-nowrap",
        n ? "bg-text text-ground" : "bg-inner text-text hover:bg-chip",
      )}
      width={280}
      align="right"
    >
      <div className="flex flex-col gap-3 p-3">
        {SHOW_OPTIONS.map((o) => (
          <Toggle
            key={o.kind}
            checked={!hidden.has(o.kind)}
            onChange={(on) => onChange(toggleTo(hidden, o.kind, !on))}
            label={o.label}
            description={o.description}
          />
        ))}
        {n > 0 && (
          <button
            type="button"
            onClick={() => onChange(new Set())}
            className="text-muted hover:text-text w-fit cursor-pointer text-[13px] underline-offset-2 hover:underline"
          >
            Show everything
          </button>
        )}
      </div>
    </Menu>
  );
}

function toggleTo<T>(s: Set<T>, v: T, add: boolean) {
  const n = new Set(s);
  if (add) n.add(v);
  else n.delete(v);
  return n;
}
