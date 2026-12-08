"use client";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ReminderChannel, ReminderLink } from "@/db/schema/reminders";
import type { ReminderView } from "@/server/reminders/service";
import type { ChannelStatus } from "@/server/notify/prefs";
import { ScrollArea } from "@/components/ui/layout";
import { PillButton } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { expand } from "@/server/reminders/lib/rrule";
import { describeRRule, rruleToSpec, specToRRule, type CustomUnit, type RepeatKind, type RepeatSpec } from "@/server/reminders/lib/repeat";
import { alertLabel } from "@/server/reminders/schedule";
import { fmtDate, fmtDateInput, fmtTime, fmtWhen, isValidTimeZone, MONTHS, WEEKDAYS, zonedParts, zonedToUtc } from "@/server/reminders/lib/time";
import {
  completeAction,
  deleteAction,
  duplicateAction,
  pauseAction,
  saveReminder,
  snoozeAction,
  testSendAction,
  type ReminderForm,
} from "@/app/(app)/reminders/actions";

type Detail = {
  reminder: ReminderView;
  next: string[];
  deliveries: { id: number; at: string; kind: string; channel: string | null; status: string; attempts: number; text: string | null }[];
};

const REPEATS: { kind: RepeatKind; label: string }[] = [
  { kind: "never", label: "Never" },
  { kind: "daily", label: "Daily" },
  { kind: "weekdays", label: "Weekdays" },
  { kind: "weekly", label: "Weekly" },
  { kind: "monthly", label: "Monthly" },
  { kind: "yearly", label: "Yearly" },
  { kind: "custom", label: "Custom" },
];
const DAY_SHORT = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const PRESET_ALERTS = [0, 10, 60, 1440];
const CHANNELS: { id: ReminderChannel; icon: string; name: string; iconClass: string }[] = [
  { id: "whatsapp", icon: "WA", name: "WhatsApp", iconClass: "bg-[rgba(141,184,169,.16)] text-ok" },
  { id: "telegram", icon: "TG", name: "Telegram", iconClass: "bg-[rgba(127,166,217,.16)] text-blue" },
  { id: "mail", icon: "@", name: "Mail", iconClass: "bg-chip text-[#C9C6BE]" },
];
const LINK_HREF: Record<ReminderLink["type"], (id: number) => string> = {
  task: (id) => `/projects?task=${id}`,
  project: (id) => `/projects/${id}`,
  note: (id) => `/notes?id=${id}`,
  event: (id) => `/calendar?event=${id}`,
  mail: (id) => `/mail?id=${id}`,
};
const ACTOR: Record<string, string> = { user: "you", claude_mcp: "Claude · MCP", system: "system" };

const inp = "bg-ground border border-[#2E2E2B] rounded-xl text-text px-3 py-[9px] text-sm outline-none focus:border-border-strong min-w-0";
const pill = (on: boolean) =>
  cn("cursor-pointer rounded-full px-3 py-[5px] text-xs whitespace-nowrap transition-colors", on ? "bg-text text-ground" : "bg-chip text-[#C9C6BE] hover:bg-[#2A2A28]");

function Switch({ on, onClick, label, disabled }: { on: boolean; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn("relative h-5 w-[34px] shrink-0 cursor-pointer rounded-[10px] transition-colors disabled:opacity-40", on ? "bg-ok" : "bg-border-strong")}
    >
      <i className={cn("bg-ground absolute top-[3px] h-3.5 w-3.5 rounded-[7px] transition-[left]", on ? "left-[17px]" : "left-[3px]")} />
    </button>
  );
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border-border flex flex-col gap-3 border-t px-[22px] py-[18px]">
      <div className="flex items-center justify-between gap-3">
        <span className="lbl">{title}</span>
        {right}
      </div>
      {children}
    </div>
  );
}

function fmtStamp(iso: string, tz: string) {
  const d = new Date(iso);
  const p = zonedParts(d, tz);
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}, ${fmtTime(d, tz)}`;
}

export function ReminderDetail({
  detail,
  status,
  quiet,
  timeZones,
}: {
  detail: Detail;
  status: Record<ReminderChannel, ChannelStatus>;
  quiet: { start: string; end: string };
  timeZones: string[];
}) {
  const r = detail.reminder;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const shown = new Date(r.dueAt && !r.rrule ? r.dueAt : (r.occurrenceAt ?? r.startAt));
  const init = {
    title: r.title,
    message: r.message ?? "",
    date: fmtDateInput(shown, r.timeZone),
    time: fmtTime(shown, r.timeZone),
    tz: r.timeZone,
    spec: rruleToSpec(r.rrule),
    channels: r.channels,
    alerts: r.alerts,
    nag: !!(r.nagEveryMinutes && r.nagMax),
    nagEvery: r.nagEveryMinutes ?? 15,
    nagMax: r.nagMax ?? 3,
    alwaysSend: r.alwaysSend,
    link: r.link,
  };
  const [f, setF] = useState(init);
  const [repeatTouched, setRepeatTouched] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [custom, setCustom] = useState({ n: 30, unit: "min" as "min" | "h" | "d" });
  const [linkEdit, setLinkEdit] = useState<ReminderLink | null>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [snoozeAt, setSnoozeAt] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const setSpec = (patch: Partial<RepeatSpec>) => {
    setRepeatTouched(true);
    setF((s) => ({ ...s, spec: { ...s.spec, ...patch } }));
  };

  const timingChanged = f.date !== init.date || f.time !== init.time || f.tz !== init.tz;
  const tzOk = isValidTimeZone(f.tz);
  const startAt = useMemo(() => {
    if (!timingChanged || !tzOk) return new Date(r.startAt);
    const [y, m, d] = f.date.split("-").map(Number);
    const [h, mi] = f.time.split(":").map(Number);
    if (!y || Number.isNaN(h)) return new Date(r.startAt);
    return zonedToUtc(y, m, d, h, mi || 0, f.tz);
  }, [f.date, f.time, f.tz, timingChanged, tzOk, r.startAt]);
  const tz = tzOk ? f.tz : r.timeZone;
  const rrule = repeatTouched || timingChanged ? specToRRule(f.spec, startAt, tz) : r.rrule;

  const preview = useMemo(() => {
    const time = fmtTime(startAt, tz);
    if (!rrule) return `Once on ${fmtDate(startAt, tz)} at ${time}.`;
    try {
      const next = expand(rrule, startAt, tz, { after: new Date(), inclusive: true, limit: 3 }).map((o) => fmtDate(o.at, tz));
      const d = describeRRule(rrule, startAt, tz);
      const sentence = /^(every|hourly)/.test(d) ? d : d === "weekly" ? `every ${WEEKDAYS[zonedParts(startAt, tz).wd]}` : d;
      return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)} at ${time}. ${next.length ? `Next ${next.length}: ${next.join(" · ")}.` : "No further occurrences."}`;
    } catch {
      return "Invalid repeat rule.";
    }
  }, [rrule, startAt, tz]);

  const dirty = JSON.stringify(f) !== JSON.stringify(init) || repeatTouched;

  const act = (fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, after?: (data: unknown) => void, okMsg?: string) =>
    start(async () => {
      setError(null);
      setNotice(null);
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed");
      else {
        if (okMsg) setNotice(okMsg);
        after?.(res.data);
        router.refresh();
      }
    });

  const save = () => {
    const form: ReminderForm = {
      title: f.title,
      message: f.message || null,
      startAt: startAt.toISOString(),
      timeZone: tz,
      rrule,
      channels: f.channels,
      alerts: f.alerts,
      nagEveryMinutes: f.nag ? f.nagEvery : null,
      nagMax: f.nag ? f.nagMax : null,
      alwaysSend: f.alwaysSend,
      link: f.link,
    };
    act(() => saveReminder(r.id, form), undefined, "Saved");
  };

  const toggleChannel = (c: ReminderChannel) =>
    set("channels", f.channels.includes(c) ? f.channels.filter((x) => x !== c) : [...f.channels, c]);
  const toggleAlert = (m: number) =>
    set("alerts", f.alerts.includes(m) ? (f.alerts.length > 1 ? f.alerts.filter((x) => x !== m) : f.alerts) : [...f.alerts, m].sort((a, b) => a - b));
  const customAlerts = f.alerts.filter((a) => !PRESET_ALERTS.includes(a));
  const startP = zonedParts(startAt, tz);
  const nth = Math.ceil(startP.d / 7);
  const ends = f.spec.ends ?? { mode: "never" as const };
  const telegramOn = f.channels.includes("telegram");
  const done = r.status === "done";

  return (
    <>
      {/* Fixed header */}
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 px-[22px] pt-5 pb-4">
        <div className="flex min-w-[240px] flex-[1_1_260px] flex-col gap-1">
          <span className="lbl">Reminder{r.paused ? " · paused" : done ? " · done" : r.snoozed ? " · snoozed" : ""}</span>
          <input
            aria-label="Title"
            value={f.title}
            onChange={(e) => set("title", e.target.value)}
            className="font-display text-text -mx-1 w-full min-w-0 rounded-lg bg-transparent px-1 text-[22px] leading-tight font-light outline-none focus:bg-[#1C1C1B]"
          />
          <span className="text-faint font-mono text-[11px]">
            created {fmtStamp(r.createdAt, tz)} by {ACTOR[r.createdBy]} · updated {fmtWhen(new Date(r.updatedAt), tz).toLowerCase()} by {ACTOR[r.updatedBy]}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!done && (
            <PillButton variant="primary" size="sm" disabled={pending} onClick={() => act(() => completeAction(r.id), undefined, r.rrule ? "Done, moved to the next time" : "Done")}>
              Done
            </PillButton>
          )}
          <span className="relative">
            <PillButton variant="soft" size="sm" aria-expanded={snoozeOpen} onClick={() => setSnoozeOpen((o) => !o)}>
              Snooze
            </PillButton>
            {snoozeOpen && (
              <div
                className="bg-card border-border-strong absolute right-0 z-20 mt-2 flex w-56 flex-col gap-1 rounded-2xl border p-2 shadow-xl"
                onKeyDown={(e) => e.key === "Escape" && setSnoozeOpen(false)}
              >
                {(
                  [
                    ["10m", "10 min"],
                    ["1h", "1 h"],
                    ["tomorrow", "Tomorrow 09:00"],
                  ] as const
                ).map(([p, l]) => (
                  <button
                    key={p}
                    className="hover:bg-inner cursor-pointer rounded-xl px-3 py-2 text-left text-sm"
                    onClick={() => {
                      setSnoozeOpen(false);
                      act(() => snoozeAction(r.id, { preset: p }), undefined, `Snoozed ${l}`);
                    }}
                  >
                    {l}
                  </button>
                ))}
                <div className="flex gap-1.5 p-1">
                  <input aria-label="Snooze until" type="datetime-local" value={snoozeAt} onChange={(e) => setSnoozeAt(e.target.value)} className={cn(inp, "flex-1 px-2 py-1.5 text-xs")} />
                  <button
                    className="bg-chip hover:bg-inner cursor-pointer rounded-xl px-2 text-xs disabled:opacity-40"
                    disabled={!snoozeAt}
                    onClick={() => {
                      const [d, t] = snoozeAt.split("T");
                      const [y, m, dd] = d.split("-").map(Number);
                      const [h, mi] = t.split(":").map(Number);
                      setSnoozeOpen(false);
                      act(() => snoozeAction(r.id, { until: zonedToUtc(y, m, dd, h, mi, tz).toISOString() }), undefined, "Snoozed");
                    }}
                  >
                    Set
                  </button>
                </div>
              </div>
            )}
          </span>
          <PillButton variant="soft" size="sm" disabled={pending} onClick={() => act(() => pauseAction(r.id, !r.paused), undefined, r.paused ? "Resumed" : "Paused")}>
            {r.paused ? "Resume" : "Pause"}
          </PillButton>
          <PillButton
            variant="soft"
            size="sm"
            disabled={pending}
            onClick={() => act(() => duplicateAction(r.id), (d) => router.push(`/reminders/${(d as { id: number }).id}`, { scroll: false }))}
          >
            Duplicate
          </PillButton>
          {confirmDelete ? (
            <PillButton variant="danger" size="sm" disabled={pending} onClick={() => act(() => deleteAction(r.id), () => router.push("/reminders", { scroll: false }))}>
              Confirm delete
            </PillButton>
          ) : (
            <PillButton variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>
              Delete
            </PillButton>
          )}
        </div>
      </div>

      {(error || notice) && (
        <div role={error ? "alert" : "status"} className={cn("mx-[22px] mb-3 rounded-xl px-3 py-2 text-sm", error ? "text-accent bg-[rgba(240,138,110,.1)]" : "bg-inner text-text-soft")}>
          {error ?? notice}
        </div>
      )}

      <ScrollArea maxHeight={620} label="Reminder settings" className="flex flex-col">
        <Section title="When">
          <div className="flex flex-wrap gap-2.5">
            <label className="flex min-w-[130px] flex-[1_1_130px] flex-col gap-1.5">
              <span className="text-muted text-xs">Date</span>
              <input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} className={inp} />
            </label>
            <label className="flex min-w-[100px] flex-[1_1_100px] flex-col gap-1.5">
              <span className="text-muted text-xs">Time</span>
              <input type="time" value={f.time} onChange={(e) => set("time", e.target.value)} className={inp} />
            </label>
            <label className="flex min-w-[160px] flex-[1_1_160px] flex-col gap-1.5">
              <span className="text-muted text-xs">Time zone</span>
              <input list="tz-list" value={f.tz} onChange={(e) => set("tz", e.target.value)} className={cn(inp, !tzOk && "border-accent")} />
              <datalist id="tz-list">
                {timeZones.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </label>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-muted text-xs">Repeat</span>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Repeat">
              {REPEATS.map((o) => (
                <button key={o.kind} type="button" role="radio" aria-checked={f.spec.kind === o.kind} className={pill(f.spec.kind === o.kind)} onClick={() => setSpec({ kind: o.kind })}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          {(f.spec.kind === "weekly" || (f.spec.kind === "custom" && f.spec.unit === "weeks")) && (
            <div className="flex flex-col gap-1.5">
              <span className="text-muted text-xs">On</span>
              <div className="flex flex-wrap gap-1.5">
                {DAY_SHORT.map((d, i) => {
                  const days = f.spec.days?.length ? f.spec.days : [startP.wd];
                  const on = days.includes(i);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setSpec({ days: on ? (days.length > 1 ? days.filter((x) => x !== i) : days) : [...days, i].sort() })}
                      className={cn("h-[34px] w-[34px] cursor-pointer rounded-full font-mono text-xs", on ? "bg-text text-ground" : "bg-chip text-muted hover:text-text")}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {f.spec.kind === "monthly" && (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={pill(f.spec.monthly !== "nth")} onClick={() => setSpec({ monthly: "day" })}>
                On day {startP.d}
              </button>
              <button type="button" className={pill(f.spec.monthly === "nth")} onClick={() => setSpec({ monthly: "nth" })}>
                On the {nth >= 5 ? "last" : ["1st", "2nd", "3rd", "4th"][nth - 1]} {WEEKDAYS[startP.wd]}
              </button>
            </div>
          )}
          {f.spec.kind === "custom" && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">Every</span>
              <input
                aria-label="Interval"
                type="number"
                min={1}
                value={f.spec.interval ?? 1}
                onChange={(e) => setSpec({ interval: Math.max(1, Number(e.target.value) || 1) })}
                className={cn(inp, "w-20")}
              />
              <select aria-label="Unit" value={f.spec.unit ?? "days"} onChange={(e) => setSpec({ unit: e.target.value as CustomUnit })} className={inp}>
                {(["minutes", "hours", "days", "weeks", "months"] as const).map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
              {(f.spec.unit === "hours" || f.spec.unit === "minutes") && (
                <>
                  <span className="text-muted">between</span>
                  <input
                    aria-label="Window start hour"
                    type="number"
                    min={0}
                    max={23}
                    value={f.spec.windowStart ?? ""}
                    placeholder="09"
                    onChange={(e) => setSpec({ windowStart: e.target.value === "" ? undefined : Math.min(23, Math.max(0, Number(e.target.value))) })}
                    className={cn(inp, "w-16")}
                  />
                  <span className="text-muted">and</span>
                  <input
                    aria-label="Window end hour"
                    type="number"
                    min={0}
                    max={23}
                    value={f.spec.windowEnd ?? ""}
                    placeholder="19"
                    onChange={(e) => setSpec({ windowEnd: e.target.value === "" ? undefined : Math.min(23, Math.max(0, Number(e.target.value))) })}
                    className={cn(inp, "w-16")}
                  />
                  <span className="text-muted">h</span>
                </>
              )}
            </div>
          )}
          {f.spec.kind !== "never" && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted mr-1 text-xs">Ends</span>
              <button type="button" className={pill(ends.mode === "never")} onClick={() => setSpec({ ends: { mode: "never" } })}>
                Never
              </button>
              <button
                type="button"
                className={pill(ends.mode === "on")}
                onClick={() => setSpec({ ends: { mode: "on", date: ends.mode === "on" ? ends.date : fmtDateInput(new Date(startAt.getTime() + 90 * 86400000), tz) } })}
              >
                On date
              </button>
              {ends.mode === "on" && (
                <input aria-label="End date" type="date" value={ends.date} onChange={(e) => setSpec({ ends: { mode: "on", date: e.target.value } })} className={cn(inp, "py-1 text-xs")} />
              )}
              <button type="button" className={pill(ends.mode === "after")} onClick={() => setSpec({ ends: { mode: "after", count: ends.mode === "after" ? ends.count : 10 } })}>
                After {ends.mode === "after" ? ends.count : 10} times
              </button>
              {ends.mode === "after" && (
                <input
                  aria-label="Number of times"
                  type="number"
                  min={1}
                  value={ends.count}
                  onChange={(e) => setSpec({ ends: { mode: "after", count: Math.max(1, Number(e.target.value) || 1) } })}
                  className={cn(inp, "w-20 py-1 text-xs")}
                />
              )}
            </div>
          )}
          <div className="text-text-soft bg-inner rounded-xl px-3 py-2.5 text-[13px]" aria-live="polite">
            {preview}
          </div>
        </Section>

        <Section
          title="Notify me via"
          right={
            <Link href="/settings#notifications" className="text-muted hover:text-text font-mono text-[11px] no-underline">
              Channels in Settings →
            </Link>
          }
        >
          {r.channelWarning && !done && <div className="text-accent rounded-xl bg-[rgba(240,138,110,.08)] px-3 py-2 text-[13px]">{r.channelWarning}</div>}
          {CHANNELS.map((c) => {
            const s = status[c.id];
            const on = f.channels.includes(c.id);
            return (
              <div key={c.id} className="flex items-center gap-3">
                <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-[10px] font-mono text-[11px]", c.iconClass)}>{c.icon}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm">
                    {c.name}
                    {!s.ready && <span className="text-accent ml-2 font-mono text-[10px] uppercase">{s.enabled ? "not set up" : "off"}</span>}
                  </span>
                  <span className="text-muted truncate text-xs">{s.detail}</span>
                </span>
                {s.ready && (
                  <button
                    type="button"
                    className="text-muted hover:text-text cursor-pointer font-mono text-[10px] tracking-[0.08em] uppercase"
                    disabled={pending}
                    onClick={() => act(() => testSendAction(r.id, c.id), undefined, `Test sent via ${c.name}`)}
                  >
                    Test
                  </button>
                )}
                <Switch on={on} label={`Notify via ${c.name}`} onClick={() => toggleChannel(c.id)} />
              </div>
            );
          })}
        </Section>

        <Section title="Alerts">
          <div className="flex flex-wrap gap-1.5">
            {PRESET_ALERTS.map((m) => (
              <button key={m} type="button" aria-pressed={f.alerts.includes(m)} className={pill(f.alerts.includes(m))} onClick={() => toggleAlert(m)}>
                {alertLabel(m)}
              </button>
            ))}
            {customAlerts.map((m) => (
              <button key={m} type="button" aria-label={`Remove ${alertLabel(m)}`} className={pill(true)} onClick={() => toggleAlert(m)}>
                {alertLabel(m)} ×
              </button>
            ))}
            <span className="flex items-center gap-1">
              <input
                aria-label="Custom alert amount"
                type="number"
                min={1}
                value={custom.n}
                onChange={(e) => setCustom({ ...custom, n: Math.max(1, Number(e.target.value) || 1) })}
                className={cn(inp, "w-16 py-1 text-xs")}
              />
              <select aria-label="Custom alert unit" value={custom.unit} onChange={(e) => setCustom({ ...custom, unit: e.target.value as "min" | "h" | "d" })} className={cn(inp, "py-1 text-xs")}>
                <option value="min">min</option>
                <option value="h">h</option>
                <option value="d">days</option>
              </select>
              <button
                type="button"
                className="text-muted hover:text-text cursor-pointer rounded-full px-2 py-1 text-xs"
                onClick={() => {
                  const m = custom.n * (custom.unit === "d" ? 1440 : custom.unit === "h" ? 60 : 1);
                  if (!f.alerts.includes(m)) set("alerts", [...f.alerts, m].sort((a, b) => a - b));
                }}
              >
                + Custom
              </button>
            </span>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <div className="flex flex-[1_1_220px] flex-col gap-1.5">
              <span className="text-muted flex items-center gap-2 text-xs">
                <Switch on={f.nag} label="Repeat if I don't react" onClick={() => set("nag", !f.nag)} disabled={!telegramOn} />
                If I don&apos;t react {!telegramOn && <span className="text-faint">(needs Telegram)</span>}
              </span>
              <span className={cn("flex items-center gap-1.5 text-sm", !(f.nag && telegramOn) && "opacity-40")}>
                Repeat every
                <input
                  aria-label="Nag every minutes"
                  type="number"
                  min={1}
                  value={f.nagEvery}
                  disabled={!(f.nag && telegramOn)}
                  onChange={(e) => set("nagEvery", Math.max(1, Number(e.target.value) || 1))}
                  className={cn(inp, "w-16 py-1")}
                />
                min, max
                <input
                  aria-label="Nag max times"
                  type="number"
                  min={1}
                  max={20}
                  value={f.nagMax}
                  disabled={!(f.nag && telegramOn)}
                  onChange={(e) => set("nagMax", Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  className={cn(inp, "w-14 py-1")}
                />
                ×
              </span>
            </div>
            <div className="flex flex-[1_1_220px] flex-col gap-1.5">
              <span className="text-muted text-xs">Quiet hours</span>
              <span className={cn(inp, "text-sm", f.alwaysSend && "text-muted line-through")}>
                {quiet.start} – {quiet.end} · hold until {quiet.end}
              </span>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={f.alwaysSend} onChange={(e) => set("alwaysSend", e.target.checked)} className="h-4 w-4 accent-[#EDEBE6]" />
                Always send (ignore quiet hours)
              </label>
            </div>
          </div>
          <span className="text-muted text-xs">
            Reply <span className="text-text-soft font-mono">done</span>, <span className="text-text-soft font-mono">snooze 1h</span> or{" "}
            <span className="text-text-soft font-mono">tomorrow</span> in Telegram to act on it. WhatsApp and mail carry a link.
          </span>
        </Section>

        <Section title="Details">
          <label className="flex flex-col gap-1.5">
            <span className="text-muted text-xs">Message</span>
            <textarea rows={2} value={f.message} onChange={(e) => set("message", e.target.value)} className={cn(inp, "resize-y")} placeholder="What should the message say?" />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted text-xs">Linked to</span>
            {f.link ? (
              <span className="bg-chip inline-flex items-center gap-1 rounded-full pr-1 pl-3 text-xs">
                <Link href={LINK_HREF[f.link.type](f.link.id)} className="text-text py-[5px] no-underline hover:underline">
                  {f.link.label}
                </Link>
                <button type="button" aria-label="Remove link" className="text-muted hover:text-text cursor-pointer rounded-full px-1.5" onClick={() => set("link", null)}>
                  ×
                </button>
              </span>
            ) : (
              <span className="text-faint text-xs">nothing</span>
            )}
            {linkEdit ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <select aria-label="Link type" value={linkEdit.type} onChange={(e) => setLinkEdit({ ...linkEdit, type: e.target.value as ReminderLink["type"] })} className={cn(inp, "py-1 text-xs")}>
                  {(["task", "project", "note", "event", "mail"] as const).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <input aria-label="Linked id" type="number" min={1} value={linkEdit.id || ""} placeholder="id" onChange={(e) => setLinkEdit({ ...linkEdit, id: Number(e.target.value) })} className={cn(inp, "w-16 py-1 text-xs")} />
                <input aria-label="Link label" value={linkEdit.label} placeholder="Label" onChange={(e) => setLinkEdit({ ...linkEdit, label: e.target.value })} className={cn(inp, "w-40 py-1 text-xs")} />
                <button
                  type="button"
                  disabled={!linkEdit.id}
                  className="bg-chip cursor-pointer rounded-full px-3 py-1 text-xs disabled:opacity-40"
                  onClick={() => {
                    const t = linkEdit.type;
                    set("link", { ...linkEdit, label: linkEdit.label.trim() || `${t.charAt(0).toUpperCase()}${t.slice(1)} · #${linkEdit.id}` });
                    setLinkEdit(null);
                  }}
                >
                  Link
                </button>
              </span>
            ) : (
              <button type="button" className={pill(false)} onClick={() => setLinkEdit({ type: "task", id: 0, label: "" })}>
                + task, note, event, mail
              </button>
            )}
          </div>
        </Section>

        <Section
          title="Delivery log"
          right={
            <button type="button" aria-expanded={showLog} onClick={() => setShowLog((s) => !s)} className="text-muted hover:text-text cursor-pointer font-mono text-[11px]">
              {showLog ? "Hide" : `Show · ${detail.deliveries.length} entries`}
            </button>
          }
        >
          {showLog && (
            <div className="flex flex-col gap-1.5">
              {detail.deliveries.length === 0 && <span className="text-muted text-sm">Nothing sent yet.</span>}
              {detail.deliveries.map((l) => (
                <div key={l.id} className="flex gap-3 text-[13px]">
                  <span className="text-faint w-[110px] shrink-0 font-mono text-[11px]">{fmtWhen(new Date(l.at), tz)}</span>
                  <span className={cn(l.status === "failed" ? "text-accent" : l.status === "retrying" || l.status === "fallback" ? "text-[#E0B567]" : "text-[#C9C6BE]")}>
                    {l.text ?? `${l.kind} · ${l.channel ?? ""}`}
                    {l.kind !== "action" && <span className="text-faint"> · {l.status}{l.attempts > 1 ? ` after ${l.attempts} tries` : ""}</span>}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Section>
      </ScrollArea>

      {dirty && (
        <div className="border-border bg-card flex shrink-0 items-center justify-between gap-3 rounded-b-[24px] border-t px-[22px] py-3">
          <span className="text-muted text-xs">Unsaved changes</span>
          <span className="flex gap-2">
            <PillButton
              variant="ghost"
              size="sm"
              onClick={() => {
                setF(init);
                setRepeatTouched(false);
              }}
            >
              Discard
            </PillButton>
            <PillButton variant="primary" size="sm" disabled={pending || !f.title.trim() || !tzOk} onClick={save}>
              Save
            </PillButton>
          </span>
        </div>
      )}
    </>
  );
}
