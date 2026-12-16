"use client";
// Settings › Calendar (in the settings modal, opened from the Calendars card and the work-hours
// marker): where new events go (default + smart target rules), busy blockers, work hours and view.
// These were three cards below the grid, then a dialog of the calendar page (VITA-146).
import { useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { PillButton, fieldClass } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/controls";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { useSectionSave } from "@/components/settings/save-context";
import { calendarLabel } from "./format";
import type { TargetRule } from "@/server/calendar/pure";
import type { CalendarPrefs } from "@/server/calendar/config";
import {
  deleteBlockerRuleAction,
  savePrefsAction,
  saveTargetRulesAction,
  setBlockerRuleAction,
  updateCalendarAction,
} from "@/app/(app)/calendar/actions";
import { useRouter } from "next/navigation";
import type { BlockerRuleView, CalendarView } from "./types";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fromTime = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
};
type Notify = (msg: string, tone?: "ok" | "error") => void;

type Patch = (id: number, patch: { isDefaultTarget?: boolean }) => void;

/** The three blocks of Settings › Calendar (rendered in the settings modal). */
export function CalendarSettingsBody({
  calendars,
  targetRules,
  blockerRules,
  prefs,
  notify,
  onPatch,
  onSaved,
}: {
  calendars: CalendarView[];
  targetRules: TargetRule[];
  blockerRules: BlockerRuleView[];
  prefs: CalendarPrefs;
  notify: Notify;
  onPatch: Patch;
  onSaved: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <TargetRulesCard calendars={calendars} rules={targetRules} notify={notify} onSaved={onSaved} onPatch={onPatch} />
      <PrefsCard prefs={prefs} notify={notify} onSaved={onSaved} />
      <BlockersCard calendars={calendars} rules={blockerRules} notify={notify} onSaved={onSaved} />
    </div>
  );
}

function Section({ id, title, info, action, children }: { id: string; title: string; info?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="border-line flex flex-col gap-3 border-t pt-6 first:border-t-0 first:pt-0"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h4 id={`${id}-title`} className="m-0 text-[15px] font-medium">
            {title}
          </h4>
          {info && <p className="text-muted m-0 text-[13px] leading-snug text-pretty">{info}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

const dayPill = (on: boolean) =>
  cn("rounded-chip h-7 min-w-9 cursor-pointer border px-2 text-[12px] font-medium transition-colors duration-150", on ? "bg-accent-soft border-accent/45 text-accent-text" : "bg-chip border-border text-muted hover:text-text hover:bg-chip-hover");

function TargetRulesCard({ calendars, rules, notify, onSaved, onPatch }: { calendars: CalendarView[]; rules: TargetRule[]; notify: Notify; onSaved: () => void; onPatch: Patch }) {
  const writable = calendars.filter((c) => c.canWrite && c.enabled);
  const defaultId = writable.find((c) => c.isDefaultTarget)?.id ?? writable[0]?.id;
  const hasReadOnly = calendars.some((c) => c.enabled && !c.canWrite);
  const [list, setList] = useState(rules);
  const [dirty, setDirty] = useState(false);
  const name = (id: number) => {
    const c = calendars.find((x) => x.id === id);
    return c ? calendarLabel(c) : "Removed calendar";
  };
  const update = (i: number, patch: Partial<TargetRule>) => (
    setList((l) => l.map((r, j) => (j === i ? { ...r, ...patch } : r))),
    setDirty(true)
  );
  // Saved with the settings modal's "Save changes" (⌘S); closing with unsaved rules asks first.
  useSectionSave("calendar:targets", dirty, async () => {
    const r = await saveTargetRulesAction(list);
    if (!r.ok) {
      notify(r.error, "error");
      return r.error;
    }
    setDirty(false);
    notify("Rules saved");
    onSaved();
  });
  return (
    <Section
      id="target-rules"
      title="Where new events go"
      info="New events from this page and from Claude go to the first rule that matches their time, otherwise to the default calendar."
    >
      <label className="flex flex-col gap-1.5">
        <span className="lbl">Default calendar</span>
        <select
          id="default-calendar"
          className={fieldClass}
          value={defaultId ?? ""}
          onChange={(e) => onPatch(Number(e.target.value), { isDefaultTarget: true })}
          disabled={!writable.length}
        >
          {!writable.length && <option value="">No calendar you can add events to</option>}
          {writable.map((c) => (
            <option key={c.id} value={c.id}>
              {calendarLabel(c)}
            </option>
          ))}
        </select>
        {hasReadOnly && <span className="text-faint text-[12px]">Read-only calendars can&apos;t receive new events.</span>}
      </label>
      <div className="flex items-center justify-between gap-3">
        <span className="lbl">Rules by time</span>
        {writable.length > 0 && (
          <PillButton size="sm" variant="soft" onClick={() => (setList((l) => [...l, { days: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 1080, calendarId: writable[0].id }]), setDirty(true))}>
            Add rule
          </PillButton>
        )}
      </div>
      <div className="flex flex-col gap-2">
        {list.map((r, i) => (
          <div key={i} className="bg-inner rounded-inner flex flex-col gap-2 p-3">
            <div className="flex flex-wrap gap-1">
              {DAYS.map((d, k) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={r.days.includes(k + 1)}
                  onClick={() => update(i, { days: r.days.includes(k + 1) ? r.days.filter((x) => x !== k + 1) : [...r.days, k + 1].sort() })}
                  className={dayPill(r.days.includes(k + 1))}
                >
                  {d}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
              <input type="time" value={toTime(r.startMinute)} onChange={(e) => update(i, { startMinute: fromTime(e.target.value) })} className={cn(fieldClass, "px-2 py-1.5")} style={{ width: 104 }} aria-label="From" />
              <span className="text-muted">–</span>
              <input type="time" value={toTime(r.endMinute)} onChange={(e) => update(i, { endMinute: fromTime(e.target.value) })} className={cn(fieldClass, "px-2 py-1.5")} style={{ width: 104 }} aria-label="To" />
              <span className="text-muted text-[13px]">go to</span>
              <select value={r.calendarId} onChange={(e) => update(i, { calendarId: Number(e.target.value) })} className={cn(fieldClass, "min-w-0 flex-1 px-2 py-1.5")} style={{ width: "auto" }} aria-label="Calendar">
                {!writable.some((c) => c.id === r.calendarId) && <option value={r.calendarId}>{name(r.calendarId)}</option>}
                {writable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {calendarLabel(c)}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => (setList((l) => l.filter((_, j) => j !== i)), setDirty(true))} aria-label="Remove rule" title="Remove rule" className="text-muted hover:text-bad hover:bg-card-hover rounded-inner grid h-8 w-8 cursor-pointer place-items-center text-[16px] transition-colors duration-150">
                ×
              </button>
            </div>
          </div>
        ))}
        {!list.length && <p className="text-muted m-0 text-[13px]">No rules yet. Example: weekdays 09:00–18:00 go to your work calendar.</p>}
      </div>
    </Section>
  );
}

function BlockersCard({ calendars, rules, notify, onSaved }: { calendars: CalendarView[]; rules: BlockerRuleView[]; notify: Notify; onSaved: () => void }) {
  const enabled = calendars.filter((c) => c.enabled);
  const targets = enabled.filter((c) => c.canWrite);
  const [adding, setAdding] = useState(false);
  const [src, setSrc] = useState<number | "">("");
  const [tgt, setTgt] = useState<number | "">("");
  const [pending, start] = useTransition();
  const name = (id: number) => {
    const c = calendars.find((x) => x.id === id);
    return c ? calendarLabel(c) : "Removed calendar";
  };
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return notify(r.error ?? "Failed", "error");
      notify(msg);
      onSaved();
    });
  return (
    <Section
      id="blockers"
      title="Busy blockers"
      info="Each event in a source calendar puts a private “Busy” block into a target calendar, so people who see the target know you're busy. Titles, people and notes aren't copied."
      action={
        targets.length > 0 &&
        enabled.length > 1 && (
          <PillButton size="sm" variant="soft" onClick={() => setAdding((a) => !a)}>
            {adding ? "Cancel" : "Add rule"}
          </PillButton>
        )
      }
    >
      <div className="flex flex-col gap-2">
        {adding && (
          <div className="bg-inner rounded-inner flex flex-col gap-2 p-3 text-[12px]">
            <select value={src} onChange={(e) => setSrc(Number(e.target.value))} className={cn(fieldClass, "px-2 py-1.5")} aria-label="Source calendar">
              <option value="">Copy busy times from…</option>
              {enabled.map((c) => (
                <option key={c.id} value={c.id}>
                  {calendarLabel(c)}
                </option>
              ))}
            </select>
            <select value={tgt} onChange={(e) => setTgt(Number(e.target.value))} className={cn(fieldClass, "px-2 py-1.5")} aria-label="Target calendar">
              <option value="">…into this calendar</option>
              {targets
                .filter((c) => c.id !== src)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {calendarLabel(c)}
                  </option>
                ))}
            </select>
            <PillButton
              size="sm"
              variant="primary"
              disabled={!src || !tgt || pending}
              onClick={() => {
                run(() => setBlockerRuleAction({ sourceCalendarId: Number(src), targetCalendarId: Number(tgt) }), "Blocker rule added");
                setAdding(false);
              }}
            >
              Add rule
            </PillButton>
          </div>
        )}
        {rules.map((r) => (
          <div key={r.id} className="bg-inner rounded-inner flex flex-col gap-2 p-3">
            <div className="flex items-center gap-2 text-[13px]">
              <Toggle
                className="flex-1"
                checked={r.enabled}
                label={
                  <span className="break-words">
                    {name(r.sourceCalendarId)} <span className="text-muted">blocks</span> {name(r.targetCalendarId)}
                  </span>
                }
                onChange={(on) => run(() => setBlockerRuleAction({ ...r, enabled: on }), on ? "Rule on" : "Rule off")}
              />
            </div>
            <Toggle
              checked={r.workHoursOnly}
              label={<span className="text-[13px]">Only during work hours</span>}
              onChange={(on) => run(() => setBlockerRuleAction({ ...r, workHoursOnly: on }), "Saved")}
            />
            <Toggle
              checked={r.skipAllDay}
              label={<span className="text-[13px]">Skip all-day events</span>}
              onChange={(on) => run(() => setBlockerRuleAction({ ...r, skipAllDay: on }), "Saved")}
            />
            <button
              className="text-muted hover:text-bad w-fit cursor-pointer text-[12px] transition-colors duration-150"
              onClick={() => confirm("Remove this rule and delete the busy blocks it made?") && run(() => deleteBlockerRuleAction(r.id), "Rule removed, blockers deleted")}
            >
              Remove rule
            </button>
          </div>
        ))}
        {!rules.length && !adding && <p className="text-muted m-0 text-[13px]">No rules yet. Example: your work calendar blocks your personal one, so it shows when you&apos;re busy at work.</p>}
      </div>
    </Section>
  );
}

function PrefsCard({ prefs, notify, onSaved }: { prefs: CalendarPrefs; notify: Notify; onSaved: () => void }) {
  const [pending, start] = useTransition();
  const [wh, setWh] = useState(prefs.workHours);
  const [second, setSecond] = useState(prefs.secondTz ?? "");
  const save = (p: Parameters<typeof savePrefsAction>[0]) =>
    start(async () => {
      const r = await savePrefsAction(p);
      if (!r.ok) return notify(r.error, "error");
      notify("Saved");
      onSaved();
    });
  // Work hours are saved with the modal's "Save changes" (the toggles save at once).
  const [savedWh, setSavedWh] = useState(prefs.workHours);
  useSectionSave("calendar:hours", JSON.stringify(wh) !== JSON.stringify(savedWh), async () => {
    const r = await savePrefsAction({ workHours: wh });
    if (!r.ok) {
      notify(r.error, "error");
      return r.error;
    }
    setSavedWh(wh);
    notify("Work hours saved");
    onSaved();
  });
  return (
    <Section id="calendar-prefs" title="Work hours and view" info="Hours outside your work hours are shaded in the grid; “Find free time” and the summary count only work hours.">
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <span className="lbl">Work hours</span>
          <div className="flex flex-wrap gap-1">
            {DAYS.map((d, k) => (
              <button
                key={d}
                type="button"
                aria-pressed={wh.days.includes(k + 1)}
                onClick={() => setWh((w) => ({ ...w, days: w.days.includes(k + 1) ? w.days.filter((x) => x !== k + 1) : [...w.days, k + 1].sort() }))}
                className={dayPill(wh.days.includes(k + 1))}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input type="time" value={toTime(wh.start)} onChange={(e) => setWh((w) => ({ ...w, start: fromTime(e.target.value) }))} className={cn(fieldClass, "px-2 py-1.5")} style={{ width: 110 }} aria-label="Work starts" />
            <span className="text-muted">–</span>
            <input
              type="time"
              value={toTime(wh.end)}
              onChange={(e) => setWh((w) => ({ ...w, end: fromTime(e.target.value) }))}
              className={cn(fieldClass, "px-2 py-1.5")}
              style={{ width: 110 }}
              aria-label="Work ends"
            />
          </div>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="lbl">Second time zone</span>
          <div className="flex gap-1.5">
            <input list="tz-list" name="second-tz" autoComplete="off" spellCheck={false} value={second} onChange={(e) => setSecond(e.target.value)} placeholder="e.g. America/New_York…" className={cn(fieldClass, "px-2 py-1.5")} />
            {second !== (prefs.secondTz ?? "") && (
              <PillButton size="sm" variant="primary" disabled={pending} onClick={() => save({ secondTz: second || null })}>
                Save
              </PillButton>
            )}
          </div>
          <datalist id="tz-list">
            {["America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Tokyo", "Asia/Singapore", "Australia/Sydney", "UTC"].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </label>
        <Toggle
          checked={prefs.weekNumbers}
          onChange={(on) => save({ weekNumbers: on })}
          label="Show the week number"
          description="In the corner of the week and day grid"
        />
        <p className="text-faint m-0 text-[12px]">
          Times show in your time zone ({prefs.tz}); change it in{" "}
          <SettingsLink to="profile.timezone" className="text-text-soft underline-offset-2 hover:underline">
            Profile
          </SettingsLink>
          .
        </p>
      </div>
    </Section>
  );
}

/** Settings › Calendar inside the settings modal: saves refresh the page behind it too. */
export function CalendarSettingsPanel(p: {
  calendars: CalendarView[];
  targetRules: TargetRule[];
  blockerRules: BlockerRuleView[];
  prefs: CalendarPrefs;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<{ msg: string; tone: "ok" | "error" } | null>(null);
  const [, start] = useTransition();
  const notify: Notify = (msg, tone = "ok") => setStatus({ msg, tone });
  const onPatch: Patch = (id, patch) =>
    start(async () => {
      const r = await updateCalendarAction(id, patch);
      if (!r.ok) return notify(r.error, "error");
      notify("Default calendar changed");
      router.refresh();
    });
  return (
    <div className="flex flex-col gap-4">
      {status && (
        <p
          role={status.tone === "error" ? "alert" : "status"}
          className={cn("m-0 text-[13px]", status.tone === "error" ? "text-bad" : "text-ok")}
        >
          {status.msg}
        </p>
      )}
      <CalendarSettingsBody {...p} notify={notify} onPatch={onPatch} onSaved={() => router.refresh()} />
    </div>
  );
}
