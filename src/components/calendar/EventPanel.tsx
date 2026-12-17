"use client";
// Side panel (not a modal): view and edit, change calendar, delete, respond. Week stays visible; Esc closes.
// Read-only (Proton) events show a lock and no edit actions.
import { useEffect, useMemo, useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { SIDE_PANEL } from "@/components/ui/layout";
import { Chip, Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { pickTargetCalendar, type TargetRule } from "@/server/calendar/pure";
import type { EventDetail } from "@/server/calendar/events";
import {
  createEventAction,
  deleteEventAction,
  getEventAction,
  moveEventAction,
  respondAction,
  retryEventAction,
  unblockTaskAction,
  updateEventAction,
} from "@/app/(app)/calendar/actions";
import type { CalendarView, Occurrence } from "./types";
import { calendarLabel, formatDayLong, formatRange, fromLocalInput, toLocalInput } from "./format";
import { Lock } from "./TimeGrid";
import { videoName } from "./HoverCard";

export type PanelState =
  | { mode: "view"; occ: Occurrence }
  | { mode: "new"; start: string; end: string; allDay?: boolean; title?: string };

export function EventPanel({
  state,
  calendars,
  occurrences,
  tz,
  targetRules,
  onClose,
  onOpen,
  onSaved,
  notify,
}: {
  state: PanelState;
  calendars: CalendarView[];
  occurrences: Occurrence[];
  tz: string;
  targetRules: TargetRule[];
  onClose: () => void;
  onOpen: (o: Occurrence) => void;
  onSaved: () => void;
  notify: (msg: string, tone?: "ok" | "error") => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[aria-modal=true]")) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      aria-label={state.mode === "new" ? "New event" : "Event details"}
      className={cn(
        "bg-overlay border-border-strong fixed top-[76px] right-2 bottom-2 z-30 flex w-[min(420px,calc(100vw-16px))] rounded-card shadow-overlay flex-col gap-4 overflow-y-auto border p-6 sm:right-4 sm:bottom-4",
        // desktop: over the right edge of the calendar card, same top and bottom as the cards (PanelRow)
        SIDE_PANEL.overlay,
      )}
    >
      <div className="flex items-center justify-between">
        <span className="lbl">{state.mode === "new" ? "New event" : "Event"}</span>
        <button onClick={onClose} aria-label="Close panel (Esc)" className="text-muted hover:text-text hover:bg-card-hover -m-2 grid h-9 w-9 rounded-full cursor-pointer place-items-center text-xl leading-none transition-colors duration-150">
          ×
        </button>
      </div>
      {state.mode === "new" ? (
        <EventForm key={state.start + state.end} calendars={calendars} tz={tz} targetRules={targetRules} initial={{ title: state.title ?? "", start: state.start, end: state.end, allDay: !!state.allDay }} onDone={onSaved} onCancel={onClose} notify={notify} />
      ) : (
        <EventView key={state.occ.key} occ={state.occ} calendars={calendars} occurrences={occurrences} tz={tz} targetRules={targetRules} onOpen={onOpen} onSaved={onSaved} onClose={onClose} notify={notify} />
      )}
    </aside>
  );
}

function EventView({
  occ,
  calendars,
  occurrences,
  tz,
  targetRules,
  onOpen,
  onSaved,
  onClose,
  notify,
}: {
  occ: Occurrence;
  calendars: CalendarView[];
  occurrences: Occurrence[];
  tz: string;
  targetRules: TargetRule[];
  onOpen: (o: Occurrence) => void;
  onSaved: () => void;
  onClose: () => void;
  notify: (msg: string, tone?: "ok" | "error") => void;
}) {
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moveTo, setMoveTo] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    getEventAction(occ.eventId).then((d) => live && setDetail(d));
    return () => {
      live = false;
    };
  }, [occ.eventId, occ.syncState]);

  const cal = calendars.find((c) => c.id === occ.calendarId);
  const sources = occ.sources.map((s) => calendars.find((c) => c.id === s.calendarId)).filter(Boolean) as CalendarView[];
  const conflicts = occ.conflictWith.map((k) => occurrences.find((o) => o.key === k)).filter(Boolean) as Occurrence[];
  const readOnly = !occ.canWrite;
  const attendees = detail?.attendees ?? [];
  const writable = calendars.filter((c) => c.canWrite && c.enabled && c.id !== occ.calendarId);

  if (editing && detail)
    return (
      <EventForm
        calendars={calendars}
        tz={tz}
        targetRules={targetRules}
        initial={{
          id: detail.id,
          title: detail.title,
          start: occ.start,
          end: occ.end,
          allDay: detail.allDay,
          location: detail.location ?? "",
          notes: detail.notes ?? "",
          videoLink: detail.videoLink ?? "",
          attendees: attendees.map((a) => a.email).join(", "),
          calendarId: detail.calendarId,
          recurring: detail.recurring,
          occurrenceStart: occ.start,
        }}
        onDone={() => (setEditing(false), onSaved())}
        onCancel={() => setEditing(false)}
        notify={notify}
      />
    );

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string, close = false) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return notify(r.error ?? "Something went wrong", "error");
      notify(ok);
      onSaved();
      if (close) onClose();
    });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h2 className="m-0 flex items-center gap-2 text-[20px] leading-snug font-medium tracking-[-0.02em]">
          {readOnly && <Lock className="text-muted" />}
          <span className={cn(occ.myResponse === "declined" && "text-muted line-through")}>{occ.title}</span>
        </h2>
        <span className="text-text-soft num font-mono text-[12px]">
          {occ.allDay ? formatRange(occ.start, occ.end, tz, true) : `${formatDayLong(occ.start, tz)}, ${formatRange(occ.start, occ.end, tz, false)}`}
        </span>
        {detail?.recurring && <span className="text-muted text-[12px]">Repeats {humanRule(detail.rrule)}</span>}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {sources.map((c) => (
          <span key={c.id} className="bg-chip border-border text-text-soft rounded-chip inline-flex items-center gap-1.5 border px-2 py-0.5 text-[12px]">
            <span className="rounded-xs h-2 w-2" style={{ background: c.color }} />
            {calendarLabel(c)}
            {!c.canWrite && <Lock />}
          </span>
        ))}
        {readOnly && <Chip tone="muted">Read-only</Chip>}
        {occ.busyBlockerOf != null && <Chip tone="muted">Busy blocker</Chip>}
        {occ.createdBy === "claude_mcp" && <Chip tone="neutral" className="border-blue/40 text-blue bg-blue-soft">Created by Claude via MCP</Chip>}
        {occ.syncState === "pending" && <Chip tone="muted">saving…</Chip>}
        {occ.syncState === "error" && <Chip tone="accent">not saved</Chip>}
      </div>

      {occ.syncError && (
        <div className="text-bad bg-bad-soft rounded-inner flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]">
          <span>{occ.syncError}</span>
          {occ.syncState === "error" && (
            <PillButton size="sm" variant="danger" onClick={() => act(() => retryEventAction(occ.eventId), "Retrying")}>
              Retry
            </PillButton>
          )}
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="border-accent/45 rounded-inner flex flex-col gap-1.5 border p-3">
          <span className="lbl text-accent-text">Conflict</span>
          {conflicts.map((c) => (
            <button key={c.key} onClick={() => onOpen(c)} className="text-text-soft hover:text-text flex cursor-pointer items-center gap-2 text-left text-[13px]">
              <span className="rounded-xs h-2 w-2 shrink-0" style={{ background: calendars.find((x) => x.id === c.calendarId)?.color }} />
              <span className="truncate">{c.title}</span>
              <span className="text-muted num ml-auto shrink-0 font-mono text-[11px]">{formatRange(c.start, c.end, tz, false)}</span>
            </button>
          ))}
        </div>
      )}

      {occ.videoLink && (
        <a href={occ.videoLink} target="_blank" rel="noreferrer" className="bg-chip border-border text-text hover:bg-chip-hover inline-flex h-9 w-fit items-center rounded-full border px-4 text-[13px] font-medium no-underline transition-colors duration-150">
          Join {videoName(occ.videoLink)}
        </a>
      )}

      {detail?.location && <Detail label="Location">{detail.location}</Detail>}
      {attendees.length > 0 && (
        <Detail label={`Attendees (${attendees.length})`}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {attendees.map((a) => (
              <li key={a.email} className="flex items-center justify-between gap-2 text-[13px]">
                <span className="truncate">
                  {a.name || a.email}
                  {a.organizer && <span className="text-faint text-[11px]"> (organizer)</span>}
                </span>
                <span className="text-muted shrink-0 text-[11px]">{a.response === "needsAction" ? "No reply" : a.response ? `${a.response[0].toUpperCase()}${a.response.slice(1)}` : ""}</span>
              </li>
            ))}
          </ul>
        </Detail>
      )}
      {detail?.notes && (
        <Detail label="Notes">
          <p className="text-text-soft m-0 text-[13px] whitespace-pre-line">{detail.notes}</p>
        </Detail>
      )}
      {detail?.linkedTask && (
        <Detail label="Linked task">
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className={cn("truncate", detail.linkedTask.status === "done" && "text-muted line-through")}>{detail.linkedTask.title}</span>
            {detail.linkedTask.status === "done" && !readOnly && (
              <PillButton size="sm" variant="soft" disabled={pending} onClick={() => act(() => unblockTaskAction(detail.linkedTask!.id), "Focus block removed", true)}>
                Remove block
              </PillButton>
            )}
          </div>
        </Detail>
      )}

      {!readOnly && attendees.length > 0 && cal && cal.provider !== "icloud" && (
        <div className="flex flex-col gap-1.5">
          <span className="lbl">Your response</span>
          <div className="bg-inner border-border flex w-fit gap-0.5 rounded-full border p-0.5" role="group" aria-label="Your response">
            {(["accepted", "tentative", "declined"] as const).map((r) => (
              <button
                key={r}
                disabled={pending}
                onClick={() => act(() => respondAction(occ.eventId, r), "Response sent")}
                aria-pressed={occ.myResponse === r}
                className={cn("h-7 cursor-pointer rounded-full border px-3 text-[12px] font-medium capitalize transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50", occ.myResponse === r ? "bg-chip-hover border-border text-text" : "text-muted hover:text-text border-transparent")}
              >
                {r === "accepted" ? "Accept" : r === "tentative" ? "Maybe" : "Decline"}
              </button>
            ))}
          </div>
        </div>
      )}

      {!readOnly && (
        <div className="border-line mt-auto flex flex-col gap-3 border-t pt-4">
          {writable.length > 0 && occ.busyBlockerOf == null && (
            <label className="flex flex-col gap-1">
              <span className="lbl">Calendar</span>
              <select
                className={fieldClass}
                value={moveTo ?? occ.calendarId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  if (id === occ.calendarId) return setMoveTo(null);
                  if (attendees.length) setMoveTo(id);
                  else act(() => moveEventAction(occ.eventId, id, false), "Moved", true);
                }}
              >
                <option value={occ.calendarId}>{cal ? calendarLabel(cal) : ""}</option>
                {writable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {calendarLabel(c)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {moveTo && (
            <div className="bg-inner rounded-inner flex flex-col gap-2 p-3 text-[13px]">
              <span>Inform the {attendees.length} attendees from the new calendar?</span>
              <div className="flex gap-2">
                <PillButton size="sm" variant="primary" onClick={() => act(() => moveEventAction(occ.eventId, moveTo, true), "Moved, attendees informed", true)}>
                  Move and inform
                </PillButton>
                <PillButton size="sm" variant="soft" onClick={() => act(() => moveEventAction(occ.eventId, moveTo, false), "Moved without informing", true)}>
                  Move quietly
                </PillButton>
                <PillButton size="sm" variant="ghost" onClick={() => setMoveTo(null)}>
                  Cancel
                </PillButton>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {occ.busyBlockerOf == null && (
              <PillButton variant="primary" onClick={() => setEditing(true)} disabled={!detail}>
                Edit
              </PillButton>
            )}
            {!confirmDelete ? (
              <PillButton variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete
              </PillButton>
            ) : (
              <div className="bg-inner rounded-inner flex w-full flex-col gap-2 p-3 text-[13px]">
                <span>{detail?.recurring ? "Delete the whole series?" : "Delete this event?"}</span>
                <div className="flex flex-wrap gap-2">
                  {attendees.length > 1 ? (
                    <>
                      <PillButton size="sm" variant="danger" onClick={() => act(() => deleteEventAction(occ.eventId, true), "Deleted, attendees notified", true)}>
                        Delete and notify
                      </PillButton>
                      <PillButton size="sm" variant="soft" onClick={() => act(() => deleteEventAction(occ.eventId, false), "Deleted", true)}>
                        Delete quietly
                      </PillButton>
                    </>
                  ) : (
                    <PillButton size="sm" variant="danger" onClick={() => act(() => deleteEventAction(occ.eventId, false), "Deleted", true)}>
                      Delete
                    </PillButton>
                  )}
                  <PillButton size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </PillButton>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type FormInit = {
  id?: number;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  notes?: string;
  videoLink?: string;
  attendees?: string;
  calendarId?: number;
  recurring?: boolean;
  occurrenceStart?: string;
};

function EventForm({
  calendars,
  tz,
  targetRules,
  initial,
  onDone,
  onCancel,
  notify,
}: {
  calendars: CalendarView[];
  tz: string;
  targetRules: TargetRule[];
  initial: FormInit;
  onDone: () => void;
  onCancel: () => void;
  notify: (msg: string, tone?: "ok" | "error") => void;
}) {
  const [start, setStart] = useState(toLocalInput(initial.start, initial.allDay ? "UTC" : tz));
  // All-day: the End field is inclusive (last day shown), the stored end is exclusive.
  const [end, setEnd] = useState(
    initial.allDay ? toLocalInput(new Date(Date.parse(initial.end) - 86400000).toISOString(), "UTC") : toLocalInput(initial.end, tz),
  );
  const [allDay, setAllDay] = useState(initial.allDay);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const writable = calendars.filter((c) => c.canWrite && c.enabled);
  const startIso = fromLocalInput(start, tz);
  // Smart target: pre-selected by rule, changeable with one click. Read-only calendars never offered.
  const suggested = useMemo(() => (startIso ? pickTargetCalendar(new Date(startIso), tz, targetRules, writable) : null), [startIso, tz, targetRules, writable]);
  const [calendarId, setCalendarId] = useState<number | null>(initial.calendarId ?? null);
  const effectiveCal = calendarId ?? suggested;

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const s = (k: string) => String(fd.get(k) ?? "").trim();
    const sIso = allDay ? new Date(`${start.slice(0, 10)}T00:00:00Z`).toISOString() : fromLocalInput(start, tz);
    const eIso = allDay ? new Date(Date.parse(`${end.slice(0, 10)}T00:00:00Z`) + 86400000).toISOString() : fromLocalInput(end, tz);
    if (!sIso || !eIso) return setError("Pick a start and end.");
    if (allDay && eIso <= sIso) return setError("The last day can't be before the first day.");
    const attendees = s("attendees")
      .split(/[,;\s]+/)
      .filter((x) => x.includes("@"))
      .map((email) => ({ email, response: "needsAction" as const }));
    const form = {
      title: s("title"),
      start: allDay ? toWall(sIso, tz) : sIso,
      end: allDay ? toWall(eIso, tz) : eIso,
      allDay,
      location: s("location"),
      notes: s("notes"),
      videoLink: s("videoLink"),
      attendees,
    };
    setError(null);
    run(async () => {
      const r = initial.id
        ? await updateEventAction(initial.id, { ...form, occurrenceStart: initial.recurring ? initial.occurrenceStart : undefined, calendarId: calendarId && calendarId !== initial.calendarId ? calendarId : undefined })
        : await createEventAction({ ...form, calendarId: effectiveCal });
      if (!r.ok) return setError(r.error);
      notify(initial.id ? "Saved" : "Event created, saving to provider…");
      onDone();
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3.5">
      <Field label="Title">
        <input name="title" required autoFocus defaultValue={initial.title} className={fieldClass} placeholder="Call with notary" />
      </Field>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="accent-blue h-4 w-4" />
        All day
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Start">
          <input
            type={allDay ? "date" : "datetime-local"}
            value={allDay ? start.slice(0, 10) : start}
            onChange={(e) => {
              const v = allDay ? `${e.target.value}T00:00` : e.target.value;
              const delta = Date.parse(fromLocalInput(v, tz) ?? "") - Date.parse(fromLocalInput(start, tz) ?? "");
              setStart(v);
              if (!isNaN(delta)) setEnd(toLocalInput(new Date(Date.parse(fromLocalInput(end, tz)!) + delta).toISOString(), tz));
            }}
            className={fieldClass}
            required
          />
        </Field>
        <Field label="End">
          <input type={allDay ? "date" : "datetime-local"} value={allDay ? end.slice(0, 10) : end} onChange={(e) => setEnd(allDay ? `${e.target.value}T00:00` : e.target.value)} className={fieldClass} required />
        </Field>
      </div>
      <label className="flex flex-col gap-1">
        <span className="lbl flex items-center justify-between">
          Calendar
          {!initial.id && calendarId == null && suggested && <span className="text-faint">picked by smart rule</span>}
        </span>
        <div className="flex flex-wrap gap-1">
          {writable.map((c) => (
            <button
              type="button"
              key={c.id}
              onClick={() => setCalendarId(c.id)}
              aria-pressed={effectiveCal === c.id}
              className={cn("rounded-chip flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-[12px] transition-colors duration-150", effectiveCal === c.id ? "bg-accent-soft border-accent/45 text-accent-text" : "bg-chip border-border text-text-soft hover:bg-chip-hover")}
            >
              <span className="rounded-xs h-2 w-2" style={{ background: c.color }} />
              {calendarLabel(c)}
            </button>
          ))}
          {!writable.length && <span className="text-muted text-[13px]">Connect a writable calendar first.</span>}
        </div>
      </label>
      <Field label="Location">
        <input name="location" defaultValue={initial.location} className={fieldClass} />
      </Field>
      <Field label="Video link">
        <input name="videoLink" type="url" defaultValue={initial.videoLink} className={fieldClass} placeholder="https://meet.google.com/…" />
      </Field>
      <Field label="Attendees" hint="Emails, comma separated. They get an invitation from the provider.">
        <input name="attendees" defaultValue={initial.attendees} className={fieldClass} />
      </Field>
      <Field label="Notes">
        <textarea name="notes" defaultValue={initial.notes} rows={4} className={cn(fieldClass, "resize-y font-sans")} />
      </Field>
      {initial.recurring && <p className="text-muted m-0 text-[12px]">This is a repeating event. Changes apply to the whole series.</p>}
      {error && (
        <p role="alert" className="text-bad bg-bad-soft rounded-inner m-0 px-3.5 py-2.5 text-[13px]">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <PillButton type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </PillButton>
        <PillButton type="submit" variant="primary" disabled={pending || !writable.length}>
          {pending ? "Saving…" : initial.id ? "Save" : "Create"}
        </PillButton>
      </div>
    </form>
  );
}

/** All-day: send local midnight of that date so the server stores the UTC date. */
function toWall(utcMidnightIso: string, tz: string) {
  const d = utcMidnightIso.slice(0, 10);
  return fromLocalInput(`${d}T00:00`, tz)!;
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="lbl">{label}</span>
      {children}
    </div>
  );
}

function humanRule(rule: string | null) {
  if (!rule) return "";
  const f = /FREQ=(\w+)/.exec(rule)?.[1];
  const by = /BYDAY=([\w,]+)/.exec(rule)?.[1];
  const base = f === "DAILY" ? "daily" : f === "WEEKLY" ? "weekly" : f === "MONTHLY" ? "monthly" : f === "YEARLY" ? "yearly" : rule;
  return by ? `${base} on ${by.split(",").map((d) => d.slice(-2)).join(", ")}` : base;
}
