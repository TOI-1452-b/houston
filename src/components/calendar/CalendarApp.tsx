"use client";
// Calendar page client: calendars card + grid card, filters, search, hover card, side panel,
// find time, tasks drawer, keyboard shortcuts. All writes go through server actions → engine outbox.
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { CardRow, ScrollArea } from "@/components/ui/layout";
import { PillButton, Segmented } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/controls";
import { DateText } from "@/components/ui/date";
import { Menu } from "./Menu";
import { isoWeek, parseYmd, ymd, zonedParts } from "@/server/calendar/time";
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
import type { CalendarPageData, CalendarView, Occurrence } from "./types";
import { TimeGrid, type GridHandlers } from "./TimeGrid";
import { MonthGrid } from "./MonthGrid";
import { HoverCard } from "./HoverCard";
import { EventPanel, type PanelState } from "./EventPanel";
import { CalendarsCard } from "./CalendarsCard";
import { ConnectDialog } from "./ConnectDialog";
import { SettingsCards } from "./SettingsCards";
import { calendarHref, shiftDate } from "./nav";
import { formatNextFree } from "./format";

type Filter = "meetings" | "focus" | "allday";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "meetings", label: "Meetings" },
  { id: "focus", label: "Focus" },
  { id: "allday", label: "All-day" },
];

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
  const [filters, setFilters] = useState<Set<Filter>>(new Set());
  const [hideDeclined, setHideDeclined] = useState(false);
  const [hideBlockers, setHideBlockers] = useState(false);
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
  }>({
    open: !!data.findDuration,
    duration: data.findDuration ?? 60,
    range: "week",
    workOnly: true,
    slots: [],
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
      if (hideDeclined && o.myResponse === "declined") return false;
      if (hideBlockers && o.busyBlockerOf != null) return false;
      if (filters.size) {
        const ok =
          (filters.has("meetings") && o.attendeeCount > 0) ||
          (filters.has("focus") && /^focus\b/i.test(o.title)) ||
          (filters.has("allday") && o.allDay);
        if (!ok) return false;
      }
      if (q && !`${o.title} ${o.location ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data.occurrences, visibleIds, hideDeclined, hideBlockers, filters, query]);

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

  const go = useCallback(
    (view: CalendarPageData["view"], date: string) => router.push(calendarHref(view, date), { scroll: false }),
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
      if (!r.ok) return notify(r.error, "error");
      setFind({ open: true, duration: dur, range, workOnly, slots: r.data ?? [] });
      if (!r.data?.length) notify("No free slot in that range.");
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
            year: "numeric",
            timeZone: tz,
          }).format(d0)
        : weekTitle(data.days, tz);
  const legend = calendars.filter((c) => c.enabled && visibleIds.has(c.id));
  const gridDays = data.view === "month" ? data.days : data.days;
  const conflictCount = new Set(
    data.conflicts.flatMap((c) => [c.a, c.b]).filter((k) => occurrences.some((o) => o.key === k)),
  ).size;

  return (
    <>
      <CardRow className="items-stretch">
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
          onDropEvent={dropEventOnCalendar}
        />

        <section
          aria-label={title}
          className="bg-card border-border flex min-w-0 flex-[999_1_560px] flex-col gap-3 rounded-[24px] border px-3 pt-5 pb-3 sm:px-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-2">
            <h2 className="m-0 text-[17px] font-normal">{title}</h2>
            <span className="text-muted flex flex-wrap items-baseline gap-x-3 text-[13px]">
              {conflictCount > 0 && (
                <span role="status" className="text-accent inline-flex items-center gap-1.5">
                  <span aria-hidden className="bg-accent h-1.5 w-1.5 rounded-full" />
                  {conflictCount} {conflictCount === 1 ? "event overlaps" : "events overlap"}
                </span>
              )}
              {solo != null && (
                <button
                  onClick={() => setSolo(null)}
                  className="text-text cursor-pointer underline-offset-2 hover:underline"
                >
                  Only {calendars.find((c) => c.id === solo)?.displayName}, show all
                </button>
              )}
              {data.view !== "month" && data.prefs.weekNumbers && (
                <span title={`Time zone: ${tz}`}>Week {isoWeek(d0, tz)}</span>
              )}
            </span>
          </div>

          {/* Filters (one kind: event types) left, display options and tools right. */}
          <div className="flex flex-col gap-2 px-2 md:flex-row md:items-center md:justify-between">
            <div className="flex min-w-0 items-center gap-1.5">
              <div
                role="group"
                aria-label="Show only"
                className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]"
              >
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={filters.has(f.id)}
                    onClick={() => setFilters((s) => toggle(s, f.id))}
                    className={cn(
                      "h-8 shrink-0 cursor-pointer rounded-full px-3 text-[13px] whitespace-nowrap transition-colors",
                      filters.has(f.id) ? "bg-text text-ground" : "bg-inner text-muted hover:text-text",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <DisplayMenu
                hideDeclined={hideDeclined}
                hideBlockers={hideBlockers}
                onDeclined={setHideDeclined}
                onBlockers={setHideBlockers}
              />
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <label className="relative min-w-0 flex-1 md:flex-none">
                <span className="sr-only">Search events</span>
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && (setQuery(""), e.currentTarget.blur())}
                  placeholder="Search events"
                  className="bg-inner border-line h-8 w-full rounded-full border pr-8 pl-3 text-[13px] outline-none focus:border-[#34342F] md:w-[180px]"
                />
                <kbd
                  aria-hidden
                  className="text-faint border-line pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border px-1 font-mono text-[11px] leading-[16px]"
                >
                  /
                </kbd>
              </label>
              <PillButton
                size="sm"
                variant={find.open ? "primary" : "soft"}
                aria-pressed={find.open}
                onClick={() =>
                  find.open
                    ? setFind((f) => ({ ...f, open: false, slots: [] }))
                    : setFind((f) => ({ ...f, open: true }))
                }
              >
                Find time
              </PillButton>
              <PillButton
                size="sm"
                variant={drawer ? "primary" : "soft"}
                aria-pressed={drawer}
                onClick={() => setDrawer((d) => !d)}
              >
                Tasks
              </PillButton>
            </div>
          </div>

          {find.open && (
            <div className="bg-inner mx-2 flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2.5 text-[12px]">
              <span className="lbl">Find a free slot</span>
              <Segmented
                options={[
                  { value: "30", label: "30 min" },
                  { value: "60", label: "1 h" },
                  { value: "120", label: "2 h" },
                ]}
                value={String(find.duration)}
                onChange={(v) => runFind(Number(v))}
              />
              <Segmented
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
                label={<span className="text-[13px]">Only work hours</span>}
                className="items-center gap-2"
              />
              <PillButton size="sm" variant="primary" onClick={() => runFind()}>
                Search
              </PillButton>
              {find.slots.length > 0 && (
                <span className="text-ok text-[12px]">
                  {find.slots.length} free slots across all calendars. Click one to book it.
                </span>
              )}
            </div>
          )}

          <div className="flex min-h-0 gap-3">
            <div className="min-w-0 flex-1">
              {data.view === "month" ? (
                <MonthGrid
                  days={gridDays}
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
                  days={gridDays}
                  today={data.today}
                  tz={tz}
                  secondTz={data.prefs.secondTz}
                  workHours={data.prefs.workHours}
                  occurrences={occurrences}
                  calendars={calendars}
                  highlightCal={hoverCal}
                  selectedKey={panel?.mode === "view" ? panel.occ.key : null}
                  taskBars={data.taskBars}
                  freeSlots={find.open ? find.slots : []}
                  onSlotClick={(s) => openNew(s.start, s.end)}
                  handlers={handlers}
                />
              )}
            </div>
            {drawer && (
              <aside aria-label="Tasks" className="bg-inner flex w-[220px] shrink-0 flex-col gap-2 rounded-2xl p-3">
                <span className="lbl">Drag a task into the grid</span>
                <ScrollArea maxHeight={280} label="Open tasks" className="flex flex-col gap-1.5">
                  {data.openTasks.map((t) => (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/x-task-id", String(t.id));
                        e.dataTransfer.effectAllowed = "copy";
                      }}
                      className="bg-card hover:bg-card-hover flex cursor-grab flex-col gap-0.5 rounded-xl px-2.5 py-2 text-[12px] active:cursor-grabbing"
                      title="Drag into the grid to block time"
                    >
                      <span className="line-clamp-2">{t.title}</span>
                      <span className="text-muted flex items-center justify-between text-[11px]">
                        {t.dueAt ? (
                          <span>
                            Due <DateText value={t.dueAt} />
                          </span>
                        ) : (
                          "No due date"
                        )}
                        {t.linkedEventId ? (
                          <span className="text-ok">Blocked</span>
                        ) : (
                          <button
                            onClick={() =>
                              startT(async () => {
                                const r = await blockTaskAction(t.id, null);
                                if (!r.ok) return notify(r.error, "error");
                                notify(`Focus block created ${formatNextFree(r.data!.start, tz)}`);
                                refresh();
                              })
                            }
                            className="hover:text-text cursor-pointer"
                          >
                            Auto-block
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                  {!data.openTasks.length && <span className="text-muted text-[12px]">No open tasks.</span>}
                </ScrollArea>
              </aside>
            )}
          </div>

          {/* Legend: names, not just colors */}
          <div className="flex flex-wrap gap-4 px-2 pt-1">
            {legend.map((c) => (
              <span key={c.id} className="text-muted flex items-center gap-1.5 text-[12px]">
                <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: c.color }} />
                {c.fullName}
                {!c.canWrite && " (read-only)"}
              </span>
            ))}
            {data.taskBars.length > 0 && (
              <span className="text-muted flex items-center gap-1.5 text-[12px]">
                <span className="h-[2px] w-3 rounded-full bg-[#C9C6BE]" />
                Task due
              </span>
            )}
          </div>
        </section>
      </CardRow>

      <SettingsCards
        calendars={calendars}
        targetRules={data.targetRules}
        blockerRules={data.blockerRules}
        prefs={data.prefs}
        notify={notify}
        onSaved={refresh}
      />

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

function toggle<T>(s: Set<T>, v: T) {
  const n = new Set(s);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
}

function weekTitle(days: string[], tz: string) {
  const a = parseYmd(days[0], tz)!;
  const b = parseYmd(days[days.length - 1], tz)!;
  const pa = zonedParts(a, tz);
  const pb = zonedParts(b, tz);
  const month = (d: Date) => new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: tz }).format(d);
  if (pa.m === pb.m) return `${pa.d} – ${pb.d} ${month(b)} ${pb.y}`;
  return `${pa.d} ${month(a)} – ${pb.d} ${month(b)} ${pb.y}`;
}

function weekStartIso(date: string, tz: string) {
  const d = parseYmd(date, tz)!;
  const p = zonedParts(d, tz);
  return new Date(d.getTime() - (p.weekday - 1) * 86400000).toISOString();
}

/** Display options are on/off settings, not filters: they live behind one button, apart from the chips. */
function DisplayMenu({
  hideDeclined,
  hideBlockers,
  onDeclined,
  onBlockers,
}: {
  hideDeclined: boolean;
  hideBlockers: boolean;
  onDeclined: (v: boolean) => void;
  onBlockers: (v: boolean) => void;
}) {
  const hidden = Number(hideDeclined) + Number(hideBlockers);
  return (
    <Menu
      label="Display options"
      trigger={
        <span className="inline-flex items-center gap-1.5">
          Display
          {hidden > 0 && (
            <span className="bg-text text-ground num grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px]">
              {hidden}
            </span>
          )}
        </span>
      }
      triggerClassName="bg-inner text-muted hover:text-text h-8 shrink-0 rounded-full px-3 text-[13px]"
      width={260}
    >
      <div className="flex flex-col gap-3 p-2">
        <Toggle checked={!hideDeclined} onChange={(v) => onDeclined(!v)} label="Declined events" />
        <Toggle
          checked={!hideBlockers}
          onChange={(v) => onBlockers(!v)}
          label="Busy blockers"
          description="Copies that keep your other calendars busy"
        />
      </div>
    </Menu>
  );
}
