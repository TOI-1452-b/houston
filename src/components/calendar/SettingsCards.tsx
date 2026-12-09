"use client";
// Cards below the grid: smart target rules, busy blockers (v2), calendar preferences.
import { useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { ScrollArea } from "@/components/ui/layout";
import { Card, CardHeader, PillButton, fieldClass } from "@/components/ui/primitives";
import type { TargetRule } from "@/server/calendar/pure";
import type { CalendarPrefs } from "@/server/calendar/config";
import { deleteBlockerRuleAction, savePrefsAction, saveTargetRulesAction, setBlockerRuleAction } from "@/app/(app)/calendar/actions";
import type { BlockerRuleView, CalendarView } from "./types";
import { InfoTip } from "./InfoTip";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fromTime = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
};
type Notify = (msg: string, tone?: "ok" | "error") => void;

export function SettingsCards({
  calendars,
  targetRules,
  blockerRules,
  prefs,
  notify,
  onSaved,
}: {
  calendars: CalendarView[];
  targetRules: TargetRule[];
  blockerRules: BlockerRuleView[];
  prefs: CalendarPrefs;
  notify: Notify;
  onSaved: () => void;
}) {
  return (
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
      <TargetRulesCard calendars={calendars} rules={targetRules} notify={notify} onSaved={onSaved} />
      <BlockersCard calendars={calendars} rules={blockerRules} notify={notify} onSaved={onSaved} />
      <PrefsCard prefs={prefs} notify={notify} onSaved={onSaved} />
    </div>
  );
}

function TargetRulesCard({ calendars, rules, notify, onSaved }: { calendars: CalendarView[]; rules: TargetRule[]; notify: Notify; onSaved: () => void }) {
  const writable = calendars.filter((c) => c.canWrite && c.enabled);
  const [list, setList] = useState(rules);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const name = (id: number) => calendars.find((c) => c.id === id)?.fullName ?? "Removed calendar";
  const update = (i: number, patch: Partial<TargetRule>) => (setList((l) => l.map((r, j) => (j === i ? { ...r, ...patch } : r))), setDirty(true));
  const save = () =>
    start(async () => {
      const r = await saveTargetRulesAction(list);
      if (!r.ok) return notify(r.error, "error");
      setDirty(false);
      notify("Smart target rules saved");
      onSaved();
    });
  return (
    <Card id="target-rules">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            Smart target
            <InfoTip label="About smart target">New events (from the page and from Claude) go to the first matching rule&apos;s calendar. If none matches, the default calendar is used. Read-only calendars are never targets.</InfoTip>
          </span>
        }
        titleClassName="text-text"
        right={
          writable.length > 0 && (
            <PillButton size="sm" variant="soft" onClick={() => (setList((l) => [...l, { days: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 1080, calendarId: writable[0].id }]), setDirty(true))}>
              + Rule
            </PillButton>
          )
        }
      />
      <ScrollArea maxHeight={230} label="Smart target rules" className="flex flex-col gap-2">
        {list.map((r, i) => (
          <div key={i} className="bg-inner flex flex-col gap-2 rounded-xl p-3">
            <div className="flex flex-wrap gap-1">
              {DAYS.map((d, k) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={r.days.includes(k + 1)}
                  onClick={() => update(i, { days: r.days.includes(k + 1) ? r.days.filter((x) => x !== k + 1) : [...r.days, k + 1].sort() })}
                  className={cn("cursor-pointer rounded-full px-2 py-0.5 font-mono text-[10px]", r.days.includes(k + 1) ? "bg-text text-ground" : "bg-chip text-muted")}
                >
                  {d}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
              <input type="time" value={toTime(r.startMinute)} onChange={(e) => update(i, { startMinute: fromTime(e.target.value) })} className={cn(fieldClass, "w-[104px] px-2 py-1.5")} aria-label="From" />
              <span className="text-muted">–</span>
              <input type="time" value={toTime(r.endMinute)} onChange={(e) => update(i, { endMinute: fromTime(e.target.value) })} className={cn(fieldClass, "w-[104px] px-2 py-1.5")} aria-label="To" />
              <span className="text-muted">go to</span>
              <select value={r.calendarId} onChange={(e) => update(i, { calendarId: Number(e.target.value) })} className={cn(fieldClass, "w-auto min-w-0 flex-1 px-2 py-1.5")} aria-label="Calendar">
                {!writable.some((c) => c.id === r.calendarId) && <option value={r.calendarId}>{name(r.calendarId)}</option>}
                {writable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => (setList((l) => l.filter((_, j) => j !== i)), setDirty(true))} aria-label="Remove rule" className="text-muted hover:text-accent cursor-pointer px-1">
                ×
              </button>
            </div>
          </div>
        ))}
        {!list.length && <p className="text-muted m-0 text-[13px]">No rules. New events go to the default calendar.</p>}
      </ScrollArea>
      {dirty && (
        <div className="mt-3 flex justify-end">
          <PillButton size="sm" variant="primary" disabled={pending} onClick={save}>
            Save rules
          </PillButton>
        </div>
      )}
    </Card>
  );
}

function BlockersCard({ calendars, rules, notify, onSaved }: { calendars: CalendarView[]; rules: BlockerRuleView[]; notify: Notify; onSaved: () => void }) {
  const enabled = calendars.filter((c) => c.enabled);
  const targets = enabled.filter((c) => c.canWrite);
  const [adding, setAdding] = useState(false);
  const [src, setSrc] = useState<number | "">("");
  const [tgt, setTgt] = useState<number | "">("");
  const [pending, start] = useTransition();
  const name = (id: number) => calendars.find((c) => c.id === id)?.fullName ?? "Removed";
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return notify(r.error ?? "Failed", "error");
      notify(msg);
      onSaved();
    });
  return (
    <Card id="blockers">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            Busy blockers
            <InfoTip label="About busy blockers">
              Every event in the source calendar creates a private &quot;Busy&quot; block in the target. Title, attendees and notes are not copied. Updates and deletes follow. Blockers are never mirrored again and don&apos;t count as conflicts. Proton can be a source, never a target.
            </InfoTip>
          </span>
        }
        titleClassName="text-text"
        right={
          targets.length > 0 &&
          enabled.length > 1 && (
            <PillButton size="sm" variant="soft" onClick={() => setAdding((a) => !a)}>
              {adding ? "Cancel" : "+ Rule"}
            </PillButton>
          )
        }
      />
      <ScrollArea maxHeight={230} label="Busy blocker rules" className="flex flex-col gap-2">
        {adding && (
          <div className="bg-inner flex flex-col gap-2 rounded-xl p-3 text-[12px]">
            <select value={src} onChange={(e) => setSrc(Number(e.target.value))} className={cn(fieldClass, "px-2 py-1.5")} aria-label="Source calendar">
              <option value="">Source…</option>
              {enabled.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName}
                </option>
              ))}
            </select>
            <select value={tgt} onChange={(e) => setTgt(Number(e.target.value))} className={cn(fieldClass, "px-2 py-1.5")} aria-label="Target calendar">
              <option value="">Target…</option>
              {targets
                .filter((c) => c.id !== src)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName}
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
          <div key={r.id} className="bg-inner flex flex-col gap-2 rounded-xl p-3">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate">
                {name(r.sourceCalendarId)} <span className="text-muted">blocks</span> {name(r.targetCalendarId)}
              </span>
              <input
                type="checkbox"
                checked={r.enabled}
                aria-label="Rule on"
                className="accent-text h-4 w-4 cursor-pointer"
                onChange={(e) => run(() => setBlockerRuleAction({ ...r, enabled: e.target.checked }), e.target.checked ? "Rule on" : "Rule off")}
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[12px]">
              <label className="text-muted flex items-center gap-1.5">
                <input type="checkbox" checked={r.workHoursOnly} className="accent-text h-3.5 w-3.5" onChange={(e) => run(() => setBlockerRuleAction({ ...r, workHoursOnly: e.target.checked }), "Saved")} />
                Only during work hours
              </label>
              <label className="text-muted flex items-center gap-1.5">
                <input type="checkbox" checked={r.skipAllDay} className="accent-text h-3.5 w-3.5" onChange={(e) => run(() => setBlockerRuleAction({ ...r, skipAllDay: e.target.checked }), "Saved")} />
                Skip all-day
              </label>
              <button className="text-muted hover:text-accent ml-auto cursor-pointer" onClick={() => run(() => deleteBlockerRuleAction(r.id), "Rule removed, blockers deleted")}>
                Remove
              </button>
            </div>
          </div>
        ))}
        {!rules.length && !adding && <p className="text-muted m-0 text-[13px]">No rules. Example: Microsoft · Work blocks Google · Personal, so your personal calendar shows when you&apos;re busy at work.</p>}
      </ScrollArea>
    </Card>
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
  return (
    <Card id="calendar-prefs">
      <CardHeader title="View" titleClassName="text-text" right={<span className="text-muted text-[12px]">{prefs.tz}</span>} />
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
                className={cn("cursor-pointer rounded-full px-2 py-0.5 font-mono text-[10px]", wh.days.includes(k + 1) ? "bg-text text-ground" : "bg-chip text-muted")}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input type="time" value={toTime(wh.start)} onChange={(e) => setWh((w) => ({ ...w, start: fromTime(e.target.value) }))} className={cn(fieldClass, "w-[110px] px-2 py-1.5")} aria-label="Work starts" />
            <span className="text-muted">–</span>
            <input type="time" value={toTime(wh.end)} onChange={(e) => setWh((w) => ({ ...w, end: fromTime(e.target.value) }))} className={cn(fieldClass, "w-[110px] px-2 py-1.5")} aria-label="Work ends" />
            {JSON.stringify(wh) !== JSON.stringify(prefs.workHours) && (
              <PillButton size="sm" variant="primary" disabled={pending} onClick={() => save({ workHours: wh })}>
                Save
              </PillButton>
            )}
          </div>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="lbl">Second time zone</span>
          <div className="flex gap-1.5">
            <input list="tz-list" value={second} onChange={(e) => setSecond(e.target.value)} placeholder="e.g. America/New_York" className={cn(fieldClass, "px-2 py-1.5")} />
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
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={prefs.weekNumbers} onChange={(e) => save({ weekNumbers: e.target.checked })} className="accent-text h-4 w-4" />
          Show week numbers
        </label>
        <p className="text-faint m-0 text-[12px]">Times show in your time zone ({prefs.tz}); change it in Settings, Profile.</p>
      </div>
    </Card>
  );
}
