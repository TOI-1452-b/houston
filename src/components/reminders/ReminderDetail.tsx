"use client";
import { SettingsLink } from "@/components/settings/SettingsLink";
// Reminder editor (VITA-136/149, UX pass): one calm column in the order you use it.
// Title → when + repeat (with the next times) → channels and alerts → more options (collapsed) →
// message and link → delivery log (collapsed) → one meta line. Every change saves on its own.
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReminderChannel, ReminderLink } from "@/db/schema/reminders";
import type { ReminderView } from "@/server/reminders/service";
import type { ChannelStatus } from "@/server/notify/prefs";
import { EmptyState, PillButton } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/controls";
import { useDatePrefs, useFormatDate } from "@/components/ui/date";
import { cn } from "@/lib/cn";
import { expand } from "@/server/reminders/lib/rrule";
import { describeRRule, rruleToSpec, specToRRule, type CustomUnit, type RepeatKind, type RepeatSpec } from "@/server/reminders/lib/repeat";
import { alertLabel } from "@/server/reminders/schedule";
import { fmtDateInput, fmtTime, isValidTimeZone, WEEKDAYS, zonedParts, zonedToUtc } from "@/server/reminders/lib/time";
import {
  deleteAction,
  duplicateAction,
  pauseAction,
  saveReminder,
  testSendAction,
  type ReminderForm,
} from "@/app/(app)/reminders/actions";
import { ChannelGlyph } from "./ChannelIcon";
import { scheduleDelete, showNotice, usePendingDeletes } from "./undo-delete";
import { useTimingActions } from "./timing-actions";
import { takeDetailScroll, takeTitleFocus } from "./detail-scroll";
import {
  AutoTextarea,
  box,
  ChoiceChip,
  Disclosure,
  numBox,
  PickValue,
  Prop,
  QuietSelect,
  SectionTitle,
  ValueChip,
} from "./fields";

type Detail = {
  reminder: ReminderView;
  next: string[];
  deliveries: {
    id: number;
    at: string;
    kind: string;
    channel: string | null;
    status: string;
    attempts: number;
    text: string | null;
  }[];
};

/** Where channel setup lives. One link for the whole editor (the coordinator points it at the settings modal). */
/** Settings modal target for channel setup (WhatsApp, Telegram, Mail). */
export const CHANNEL_SETTINGS = "notifications.channels";

const REPEATS: { kind: RepeatKind; label: string }[] = [
  { kind: "never", label: "Doesn't repeat" },
  { kind: "daily", label: "Every day" },
  { kind: "weekdays", label: "Every weekday (Mon–Fri)" },
  { kind: "weekly", label: "Every week" },
  { kind: "monthly", label: "Every month" },
  { kind: "yearly", label: "Every year" },
  { kind: "custom", label: "Custom…" },
];
const DAY_SHORT = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const PRESET_ALERTS = [0, 10, 30, 60, 1440];
const CHANNELS: { id: ReminderChannel; name: string }[] = [
  { id: "mail", name: "Email" },
  { id: "telegram", name: "Telegram" },
  { id: "whatsapp", name: "WhatsApp" },
];
const LINK_TYPES: { type: ReminderLink["type"]; label: string }[] = [
  { type: "task", label: "Task" },
  { type: "project", label: "Project" },
  { type: "note", label: "Note" },
  { type: "event", label: "Event" },
  { type: "mail", label: "Mail" },
];
const LINK_HREF: Record<ReminderLink["type"], (id: number) => string> = {
  task: (id) => `/projects?task=${id}`,
  project: (id) => `/projects/${id}`,
  note: (id) => `/notes?id=${id}`,
  event: (id) => `/calendar?event=${id}`,
  mail: (id) => `/mail?id=${id}`,
};
const ACTOR: Record<string, string> = { user: "you", claude_mcp: "Claude", system: "the system" };
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const pad = (n: number) => String(n).padStart(2, "0");

function joinNames(names: string[]) {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
}

type FormState = {
  title: string;
  message: string;
  date: string;
  time: string;
  tz: string;
  spec: RepeatSpec;
  channels: ReminderChannel[];
  alerts: number[];
  nag: boolean;
  nagEvery: number;
  nagMax: number;
  alwaysSend: boolean;
  link: ReminderLink | null;
};

function formFrom(r: ReminderView): FormState {
  const shown = new Date(r.dueAt && !r.rrule ? r.dueAt : (r.occurrenceAt ?? r.startAt));
  return {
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
}

/** Closes a popover on Esc and on a click outside `ref`. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
      (ref.current?.querySelector("button") as HTMLButtonElement | null)?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

/** Number box that lets you clear it while typing and snaps back to the last valid value on blur. */
function NumField({
  value,
  onChange,
  min = 1,
  max = 999,
  label,
  className,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  label: string;
  className?: string;
}) {
  const [text, setText] = useState(String(value));
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setText(String(value));
  }
  return (
    <input
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      value={text}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d]/g, "");
        setText(t);
        const n = Number(t);
        if (t && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => setText(String(value))}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={cn(numBox, className)}
    />
  );
}

/** Menus inside the glass card frost explicitly (the global rule turns nested frost off). */
const frost = "[-webkit-backdrop-filter:blur(var(--blur-glass))_saturate(1.5)]! [backdrop-filter:blur(var(--blur-glass))_saturate(1.5)]!";
const menu = cn(
  "bg-card border-border-strong rounded-card shadow-overlay absolute left-0 z-30 mt-2 flex flex-col gap-0.5 border p-1",
  frost,
);
const menuItem =
  "hover:bg-card-hover focus-visible:bg-card-hover rounded-inner cursor-pointer px-3 py-2 text-left text-[13px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50";

export function ReminderDetail({
  detail,
  status,
  quiet,
  timeZones,
  afterDeleteHref = "/reminders",
}: {
  detail: Detail;
  status: Record<ReminderChannel, ChannelStatus>;
  quiet: { start: string; end: string };
  timeZones: string[];
  afterDeleteHref?: string;
}) {
  const r = detail.reminder;
  const router = useRouter();
  const fmt = useFormatDate();
  const userTz = useDatePrefs().timeZone;
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");

  // Server truth. The form follows it whenever you have nothing unsaved (a save, Done from Telegram,
  // an edit by Claude via MCP), and never overwrites what you are typing.
  const init = formFrom(r);
  const initJson = JSON.stringify(init);
  const [f, setF] = useState(init);
  const fJson = JSON.stringify(f);
  const [savedJson, setSavedJson] = useState(initJson);
  const [repeatTouched, setRepeatTouched] = useState(false);
  const [adopted, setAdopted] = useState(initJson);
  if (adopted !== initJson) {
    setAdopted(initJson);
    if (fJson === savedJson) {
      setF(init);
      setRepeatTouched(false);
      setSavedJson(initJson);
    }
  }

  const [moreOpen, setMoreOpen] = useState(() => !!(r.nagEveryMinutes && r.nagMax) || r.alwaysSend);
  const [logOpen, setLogOpen] = useState(false);
  const [linkEdit, setLinkEdit] = useState<ReminderLink | null>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [custom, setCustom] = useState({ n: 2, unit: "h" as "min" | "h" | "d" });
  const snoozeRef = useDismiss(snoozeOpen, () => setSnoozeOpen(false));
  const actionsRef = useDismiss(actionsOpen, () => setActionsOpen(false));
  const alertRef = useDismiss(alertOpen, () => setAlertOpen(false));
  const deleting = usePendingDeletes().includes(r.id);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const setSpec = (patch: Partial<RepeatSpec>) => {
    setRepeatTouched(true);
    setF((s) => ({ ...s, spec: { ...s.spec, ...patch } }));
  };

  /* ---------- derived timing ---------- */

  const tzOk = isValidTimeZone(f.tz);
  const tz = tzOk ? f.tz : r.timeZone;
  const timingChanged = f.date !== init.date || f.time !== init.time || f.tz !== init.tz;
  const startAt = useMemo(() => {
    if (!timingChanged || !tzOk) return new Date(r.startAt);
    const [y, m, d] = f.date.split("-").map(Number);
    const [h, mi] = f.time.split(":").map(Number);
    if (!y || Number.isNaN(h)) return new Date(r.startAt);
    return zonedToUtc(y, m, d, h, mi || 0, f.tz);
  }, [f.date, f.time, f.tz, timingChanged, tzOk, r.startAt]);
  const rrule = repeatTouched || timingChanged ? specToRRule(f.spec, startAt, tz) : r.rrule;
  const startP = zonedParts(startAt, tz);
  const nth = Math.ceil(startP.d / 7);
  const ends = f.spec.ends ?? { mode: "never" as const };
  const telegramPicked = f.channels.includes("telegram");
  // Repeating until you react needs Telegram picked AND working; the saved setting is kept either way.
  const telegramOn = telegramPicked && status.telegram.ready;
  const done = r.status === "done";

  const dayText = (day: string, year?: boolean) => fmt(day, { weekday: true, year: year ? "always" : undefined });

  const preview = useMemo((): { rule: string; next: string } | null => {
    if (!rrule) return null;
    try {
      const occ = expand(rrule, startAt, tz, { after: new Date(), inclusive: true, limit: 3 }).map((o) => o.at);
      const at = occ.map((o) => fmtDateInput(o, tz));
      // Several times a day: the date alone would repeat, so show the time too.
      const subDaily = /FREQ=(MINUTELY|HOURLY)/.test(rrule);
      const thisYear = String(zonedParts(new Date(), tz).y);
      const needYear = at.some((d) => !d.startsWith(thisYear));
      const d = describeRRule(rrule, startAt, tz);
      const sentence = /^(every|hourly)/.test(d) ? d : d === "weekly" ? `every ${WEEKDAYS[zonedParts(startAt, tz).wd]}` : d;
      return {
        rule: `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}${subDaily ? "" : ` at ${fmtTime(startAt, tz)}`}`,
        next: at.length
          ? `Next: ${at.map((x, i) => (subDaily ? `${dayText(x, needYear)} ${fmtTime(occ[i], tz)}` : dayText(x, needYear))).join(", ")}`
          : "No more times after today.",
      };
    } catch {
      return { rule: "This repeat rule can't be read.", next: "" };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rrule, startAt, tz, fmt]);
  const [openedAt] = useState(() => Date.now());
  const inPast = !rrule && !done && timingChanged && startAt.getTime() < openedAt - 60_000;

  /* ---------- autosave ---------- */

  const buildForm = (): ReminderForm => ({
    title: f.title.trim(),
    message: f.message.trim() || null,
    ...(timingChanged || repeatTouched ? { startAt: startAt.toISOString(), timeZone: tz, rrule } : {}),
    channels: f.channels,
    alerts: f.alerts,
    nagEveryMinutes: f.nag && telegramPicked ? f.nagEvery : null,
    nagMax: f.nag && telegramPicked ? f.nagMax : null,
    alwaysSend: f.alwaysSend,
    link: f.link,
  });
  const dirty = fJson !== savedJson;
  const canSave = !!f.title.trim() && tzOk;
  const latest = useRef({ dirty, canSave, form: buildForm, fJson });
  useEffect(() => {
    latest.current = { dirty, canSave, form: buildForm, fJson };
  });

  const saveNow = async () => {
    const cur = latest.current;
    if (!cur.dirty || !cur.canSave) return true;
    const snapshot = cur.fJson;
    setSaveState("saving");
    const res = await saveReminder(r.id, cur.form());
    if (!res.ok) {
      setError(`Couldn't save: ${res.error}`);
      setSaveState("idle");
      return false;
    }
    setSavedJson(snapshot);
    // The new rule is on the server now; later saves don't need to send timing again.
    if (latest.current.fJson === snapshot) setRepeatTouched(false);
    setError(null);
    setSaveState("saved");
    return true;
  };

  useEffect(() => {
    if (!dirty || !canSave) return;
    // Text waits a little longer so a save doesn't land mid-word.
    const t = setTimeout(() => void saveNow(), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fJson, dirty, canSave]);

  useEffect(() => {
    if (saveState !== "saved") return;
    const t = setTimeout(() => setSaveState("idle"), 2000);
    return () => clearTimeout(t);
  }, [saveState]);

  // Closing the tab in the short moment before a change is saved: ask first.
  useEffect(() => {
    if (!dirty || !canSave) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, canSave]);

  // Leaving the reminder (another row, another page) with a change still waiting: save it now.
  useEffect(
    () => () => {
      const cur = latest.current;
      if (cur.dirty && cur.canSave) void saveReminder(r.id, cur.form());
    },
    [r.id],
  );

  const act = (
    fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>,
    okMsg?: string,
    after?: (data: unknown) => void,
    busyMsg?: string,
  ) =>
    start(async () => {
      setError(null);
      setNotice(busyMsg ?? null);
      if (!(await saveNow())) return;
      const res = await fn();
      if (!res.ok) {
        setNotice(null);
        setError(res.error ?? "Something went wrong. Try again.");
      } else {
        if (okMsg) setNotice(okMsg);
        after?.(res.data);
        router.refresh();
      }
    });

  // Done and Snooze: the toast at the bottom confirms them and offers Undo.
  const timing = useTimingActions();
  const runTiming = (fn: () => Promise<string | null>) =>
    start(async () => {
      setError(null);
      setNotice(null);
      if (!(await saveNow())) return;
      const err = await fn();
      if (err) setError(err);
    });

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // On /reminders (no id) the selection is "the first open one". Put the id into the URL so a save
  // that re-sorts the list doesn't swap the reminder you are editing. No navigation, just the URL.
  useEffect(() => {
    if (window.location.pathname !== "/reminders") return;
    const q = new URLSearchParams(window.location.search);
    q.delete("new");
    window.history.replaceState(null, "", `/reminders/${r.id}${q.size ? `?${q}` : ""}`);
  }, [r.id]);

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // After the shell's own "new page starts at the top" reset, which runs after this effect.
    const t = setTimeout(() => {
      if (takeDetailScroll()) rootRef.current?.scrollIntoView({
          block: "start",
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        });
      if (takeTitleFocus()) {
        const title = rootRef.current?.querySelector<HTMLTextAreaElement>("textarea");
        title?.focus({ preventScroll: true });
        title?.select();
      }
    }, 50);
    return () => clearTimeout(t);
  }, []);

  /* ---------- small helpers ---------- */

  const toggleChannel = (c: ReminderChannel) =>
    set("channels", f.channels.includes(c) ? f.channels.filter((x) => x !== c) : [...f.channels, c]);
  const addAlert = (m: number) => {
    if (!f.alerts.includes(m)) set("alerts", [...f.alerts, m].sort((a, b) => a - b));
    setAlertOpen(false);
  };
  const removeAlert = (m: number) => f.alerts.length > 1 && set("alerts", f.alerts.filter((x) => x !== m));

  const readyChannels = CHANNELS.filter((c) => status[c.id].ready);
  const unsetChannels = CHANNELS.filter((c) => !status[c.id].ready);
  const timeZoneOptions = timeZones.includes(f.tz) ? timeZones : [f.tz, ...timeZones];
  const moreSummary = [
    f.nag && telegramOn ? `repeats every ${f.nagEvery} min until you react` : null,
    f.alwaysSend ? "sends during quiet hours" : null,
    f.tz !== userTz ? f.tz : null,
  ].filter(Boolean);

  if (deleting) return <EmptyState className="px-6" text="Deleted. Press Undo at the bottom to bring it back." />;

  const statusText =
    error ? null : notice ?? (pending ? "Working…" : saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : !canSave && dirty ? "Add a title to save" : null);
  const id = (s: string) => `rem-${r.id}-${s}`;

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 scroll-mt-4 flex-col">
      {/* ---------- header: title, then the actions you use most ---------- */}
      <div className="flex shrink-0 flex-col gap-3 px-5 pt-5 pb-4 sm:px-6">
        {(r.paused || done || r.snoozed) && (
          <span className={cn("text-[12px]", r.paused ? "text-accent-text" : "text-muted")}>
            {r.paused ? "Paused, nothing is sent until you resume it" : done ? "Done" : `Snoozed until ${r.whenText.charAt(0).toLowerCase()}${r.whenText.slice(1)}`}
          </span>
        )}
        <AutoTextarea
          aria-label="Title"
          value={f.title}
          placeholder="What should I remind you of?"
          spellCheck={false}
          onEnter="blur"
          onChange={(v) => set("title", v)}
          className="font-display text-text placeholder:text-faint hover:bg-card-hover focus:bg-inner focus:border-border rounded-inner -mx-2 block w-[calc(100%+16px)] border border-transparent bg-transparent px-2 py-1 text-[20px] leading-[1.3] font-medium tracking-[-0.02em] transition-colors duration-150"
        />
        <div className="flex flex-wrap items-center gap-2">
          {!done && (
            <PillButton
              variant="primary"
              size="sm"
              disabled={pending}
              onClick={() => runTiming(() => timing.complete(r.id, f.title.trim() || r.title))}
            >
              Done
            </PillButton>
          )}
          <span ref={snoozeRef} className="relative">
            <PillButton
              variant="outline"
              size="sm"
              aria-expanded={snoozeOpen}
              aria-haspopup="menu"
              disabled={pending}
              onClick={() => setSnoozeOpen((o) => !o)}
            >
              {done ? "Remind again" : "Snooze"}
            </PillButton>
            {snoozeOpen && (
              <div role="menu" aria-label={done ? "Remind again" : "Snooze"} className={cn(menu, "w-60")}>
                {(
                  [
                    ["10m", done ? "In 10 minutes" : "For 10 minutes"],
                    ["1h", done ? "In 1 hour" : "For 1 hour"],
                    ["tomorrow", "Tomorrow 09:00"],
                  ] as const
                ).map(([p, l]) => (
                  <button
                    key={p}
                    role="menuitem"
                    className={menuItem}
                    onClick={() => {
                      setSnoozeOpen(false);
                      runTiming(() => timing.snooze(r.id, { preset: p }));
                    }}
                  >
                    {l}
                  </button>
                ))}
                <div className="border-border mt-1 border-t pt-1">
                  <PickValue
                    kind="datetime-local"
                    label="Snooze until"
                    value=""
                    text=""
                    empty={done ? "At a date and time…" : "Until a date and time…"}
                    onPick={(v) => {
                      const [d, t] = v.split("T");
                      const [y, m, dd] = d.split("-").map(Number);
                      const [h, mi] = (t ?? "09:00").split(":").map(Number);
                      setSnoozeOpen(false);
                      runTiming(() => timing.snooze(r.id, { until: zonedToUtc(y, m, dd, h, mi, tz).toISOString() }));
                    }}
                  />
                </div>
              </div>
            )}
          </span>
          {!done && (
            <PillButton
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => act(() => pauseAction(r.id, !r.paused), r.paused ? "Resumed" : "Paused")}
            >
              {r.paused ? "Resume" : "Pause"}
            </PillButton>
          )}
          <span ref={actionsRef} className="relative">
            <button
              type="button"
              aria-label="More actions"
              title="More actions"
              aria-haspopup="menu"
              aria-expanded={actionsOpen}
              onClick={() => setActionsOpen((o) => !o)}
              className="text-muted hover:text-text hover:bg-card-hover grid h-8 w-8 cursor-pointer place-items-center rounded-full transition-colors duration-150"
            >
              <MoreHorizontal size={16} aria-hidden />
            </button>
            {actionsOpen && (
              <div role="menu" aria-label="More actions" className={cn(menu, "w-max min-w-44 [&_button]:whitespace-nowrap")}>
                <button
                  role="menuitem"
                  className={menuItem}
                  disabled={pending}
                  onClick={() => {
                    setActionsOpen(false);
                    act(
                      () => duplicateAction(r.id),
                      undefined,
                      (d) => {
                        const copyId = (d as { id: number }).id;
                        const originalId = r.id;
                        showNotice("Duplicated. You're now editing the copy.", async () => {
                          const res = await deleteAction(copyId);
                          if (!res.ok) showNotice(`Couldn't remove the copy: ${res.error}`);
                          router.push(`/reminders/${originalId}`, { scroll: false });
                          router.refresh();
                        });
                        router.push(`/reminders/${copyId}`, { scroll: false });
                      },
                    );
                  }}
                >
                  Duplicate
                </button>
                {readyChannels.map((c) => (
                  <button
                    key={c.id}
                    role="menuitem"
                    className={menuItem}
                    disabled={pending}
                    onClick={() => {
                      setActionsOpen(false);
                      act(
                        async () => {
                          const res = await testSendAction(r.id, c.id);
                          return res.ok
                            ? res
                            : { ok: false, error: `The test via ${c.name} didn't go out: ${res.error}. Check the channel in Settings.` };
                        },
                        `Test sent via ${c.name}`,
                        undefined,
                        `Sending a test via ${c.name}…`,
                      );
                    }}
                  >
                    Send a test via {c.name}
                  </button>
                ))}
                <div className="border-border my-1 border-t" />
                <button
                  role="menuitem"
                  className={cn(menuItem, "text-bad")}
                  onClick={() => {
                    setActionsOpen(false);
                    scheduleDelete(r.id, r.title || "Untitled reminder", () => router.refresh());
                    router.push(afterDeleteHref, { scroll: false });
                  }}
                >
                  Delete
                </button>
              </div>
            )}
          </span>
          <span
            aria-live="polite"
            className={cn("ml-auto min-w-0 truncate text-[12px]", !canSave && dirty ? "text-accent-text" : "text-muted")}
          >
            {statusText}
          </span>
        </div>
        {error && (
          <p role="alert" className="text-bad bg-bad-soft rounded-inner m-0 px-3 py-2 text-[13px]">
            {error}
          </p>
        )}
      </div>

      {/* ---------- body: scrolls inside the card ---------- */}
      <div
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-5 pt-1 pb-6 sm:px-6"
        aria-label="Reminder settings"
      >
        {/* When + repeat */}
        <section aria-label="When" className="flex flex-col gap-0.5">
          <Prop label="When">
            <PickValue
              kind="date"
              label="Date"
              value={f.date}
              text={dayText(f.date)}
              empty="Set date"
              tone={r.group === "overdue" && !timingChanged ? "accent" : undefined}
              onPick={(v) => set("date", v)}
            />
            <PickValue kind="time" label="Time" value={f.time} text={f.time} empty="Set time" onPick={(v) => set("time", v)} />
            {r.late && !timingChanged && <span className="text-accent-text pl-1 text-[12px]">{r.late}</span>}
            {inPast && <span className="text-accent-text basis-full pl-2 text-[12px]">This time has already passed.</span>}
          </Prop>
          <Prop label="Repeat" htmlFor={id("repeat")}>
            <QuietSelect id={id("repeat")} value={f.spec.kind} onChange={(v) => setSpec({ kind: v as RepeatKind })}>
              {REPEATS.map((o) => (
                <option key={o.kind} value={o.kind}>
                  {o.label}
                </option>
              ))}
            </QuietSelect>
          </Prop>

          {f.spec.kind === "custom" && (
            <Prop label="Every">
              <NumField
                label="Repeat interval"
                value={f.spec.interval ?? 1}
                onChange={(n) => setSpec({ interval: n })}
                className="ml-2"
              />
              <QuietSelect
                label="Repeat unit"
                value={f.spec.unit ?? "days"}
                onChange={(v) => setSpec({ unit: v as CustomUnit })}
              >
                {(["minutes", "hours", "days", "weeks", "months"] as const).map((u) => (
                  <option key={u} value={u}>
                    {(f.spec.interval ?? 1) === 1 ? u.slice(0, -1) : u}
                  </option>
                ))}
              </QuietSelect>
            </Prop>
          )}
          {f.spec.kind === "custom" && (f.spec.unit === "hours" || f.spec.unit === "minutes") && (
            <Prop label="Between">
              <QuietSelect
                label="Only from"
                value={f.spec.windowStart == null ? "" : String(f.spec.windowStart)}
                onChange={(v) => setSpec({ windowStart: v === "" ? undefined : Number(v), windowEnd: v === "" ? undefined : (f.spec.windowEnd ?? 19) })}
              >
                <option value="">Any time of day</option>
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {pad(h)}:00
                  </option>
                ))}
              </QuietSelect>
              {f.spec.windowStart != null && (
                <>
                  <span className="text-muted px-1 text-[13px]">and</span>
                  <QuietSelect
                    label="Until"
                    value={String(f.spec.windowEnd ?? 19)}
                    onChange={(v) => setSpec({ windowEnd: Number(v) })}
                  >
                    {HOURS.filter((h) => h > (f.spec.windowStart ?? 0)).map((h) => (
                      <option key={h} value={h}>
                        {pad(h)}:00
                      </option>
                    ))}
                  </QuietSelect>
                </>
              )}
            </Prop>
          )}
          {(f.spec.kind === "weekly" || (f.spec.kind === "custom" && f.spec.unit === "weeks")) && (
            <Prop label="On">
              <span className="flex flex-wrap gap-1 sm:pl-2" role="group" aria-label="Days of the week">
                {DAY_SHORT.map((d, i) => {
                  const days = f.spec.days?.length ? f.spec.days : [startP.wd];
                  const on = days.includes(i);
                  return (
                    <ChoiceChip
                      key={d}
                      on={on}
                      label={DAY_LONG[i]}
                      title={on && days.length === 1 ? "At least one day is needed" : DAY_LONG[i]}
                      className="w-8 justify-center px-0 text-[12px]"
                      onClick={() =>
                        setSpec({ days: on ? (days.length > 1 ? days.filter((x) => x !== i) : days) : [...days, i].sort() })
                      }
                    >
                      {d}
                    </ChoiceChip>
                  );
                })}
              </span>
            </Prop>
          )}
          {f.spec.kind === "monthly" && (
            <Prop label="On" htmlFor={id("monthly")}>
              <QuietSelect
                id={id("monthly")}
                value={f.spec.monthly === "nth" ? "nth" : "day"}
                onChange={(v) => setSpec({ monthly: v as "day" | "nth" })}
              >
                <option value="day">Day {startP.d}</option>
                <option value="nth">
                  The {nth >= 5 ? "last" : ["first", "second", "third", "fourth"][nth - 1]} {DAY_LONG[startP.wd]}
                </option>
              </QuietSelect>
            </Prop>
          )}
          {f.spec.kind !== "never" && (
            <Prop label="Ends" htmlFor={id("ends")}>
              <QuietSelect
                id={id("ends")}
                value={ends.mode}
                onChange={(v) =>
                  setSpec({
                    ends:
                      v === "on"
                        ? { mode: "on", date: fmtDateInput(new Date(startAt.getTime() + 90 * 86400000), tz) }
                        : v === "after"
                          ? { mode: "after", count: 10 }
                          : { mode: "never" },
                  })
                }
              >
                <option value="never">Never</option>
                <option value="on">On a date</option>
                <option value="after">After a number of times</option>
              </QuietSelect>
              {ends.mode === "on" && (
                <PickValue
                  kind="date"
                  label="End date"
                  value={ends.date}
                  text={dayText(ends.date)}
                  empty="Pick a date"
                  min={f.date}
                  onPick={(v) => setSpec({ ends: { mode: "on", date: v } })}
                />
              )}
              {ends.mode === "after" && (
                <span className="text-muted flex items-center gap-1.5 text-[13px]">
                  <NumField
                    label="Number of times"
                    value={ends.count}
                    onChange={(n) => setSpec({ ends: { mode: "after", count: n } })}
                  />
                  times
                </span>
              )}
            </Prop>
          )}
          {preview && (
            <div className="bg-inner text-text-soft rounded-inner mt-2 flex flex-col gap-0.5 px-3 py-2.5 text-[13px]" aria-live="polite">
              <span>{preview.rule}</span>
              {preview.next && <span className="text-muted num font-mono text-[12px]">{preview.next}</span>}
            </div>
          )}
        </section>

        {/* Channels + alerts */}
        <section aria-label="Notifications" className="flex flex-col gap-0.5">
          <Prop label="Notify via">
            <span className="flex flex-wrap gap-1.5 sm:pl-2">
              {CHANNELS.map((c) => {
                const ready = status[c.id].ready;
                const picked = f.channels.includes(c.id);
                // A channel that can't send is never shown as "on" (ux-rules 4.5): if this reminder
                // still has it, it reads as a warning you can remove.
                if (!ready)
                  return picked ? (
                    <ValueChip key={c.id} removeLabel={`Remove ${c.name}`} onRemove={() => toggleChannel(c.id)}>
                      <span
                        className="text-muted inline-flex items-center gap-1.5"
                        title={`${c.name} isn't set up, so this goes out another way.`}
                      >
                        <ChannelGlyph channel={c.id} />
                        {c.name} isn&apos;t set up
                      </span>
                    </ValueChip>
                  ) : null;
                return (
                  <ChoiceChip key={c.id} on={picked} onClick={() => toggleChannel(c.id)}>
                    <ChannelGlyph channel={c.id} />
                    {c.name}
                  </ChoiceChip>
                );
              })}
            </span>
            {(unsetChannels.length > 0 || f.channels.length === 0) && (
              <span className="text-muted basis-full pt-1 text-[12px] leading-snug text-pretty sm:pl-2">
                {f.channels.length === 0 && !done && "Nothing picked, so this only shows here. "}
                {unsetChannels.length > 0 && (
                  <SettingsLink to={CHANNEL_SETTINGS} className="text-text-soft hover:text-text underline-offset-2 hover:underline">
                    Set up {joinNames(unsetChannels.map((c) => c.name))}
                  </SettingsLink>
                )}
              </span>
            )}
          </Prop>
          <Prop label="Alerts">
            <span className="flex flex-wrap items-center gap-1.5 sm:pl-2">
              {f.alerts.map((m) => (
                <ValueChip
                  key={m}
                  removeLabel={`Remove alert ${alertLabel(m)}`}
                  onRemove={f.alerts.length > 1 ? () => removeAlert(m) : undefined}
                >
                  {alertLabel(m)}
                </ValueChip>
              ))}
              <span ref={alertRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={alertOpen}
                  onClick={() => setAlertOpen((o) => !o)}
                  className="text-muted hover:text-text hover:bg-card-hover inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[13px] transition-colors duration-150"
                >
                  <Plus size={14} aria-hidden />
                  Add alert
                </button>
                {alertOpen && (
                  <div role="menu" aria-label="Add alert" className={cn(menu, "w-60")}>
                    {PRESET_ALERTS.filter((m) => !f.alerts.includes(m)).map((m) => (
                      <button key={m} role="menuitem" className={menuItem} onClick={() => addAlert(m)}>
                        {alertLabel(m)}
                      </button>
                    ))}
                    <form
                      className="border-border mt-1 flex flex-col gap-1.5 border-t px-1.5 pt-2 pb-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addAlert(custom.n * (custom.unit === "d" ? 1440 : custom.unit === "h" ? 60 : 1));
                      }}
                    >
                      <span className="text-muted text-[12px]">Other time before</span>
                      <span className="flex items-center gap-1.5">
                        <NumField label="Amount" value={custom.n} onChange={(n) => setCustom((c) => ({ ...c, n }))} />
                        <select
                          aria-label="Unit"
                          value={custom.unit}
                          onChange={(e) => setCustom((c) => ({ ...c, unit: e.target.value as "min" | "h" | "d" }))}
                          className={cn(box, "h-8 flex-1 py-0")}
                        >
                          <option value="min">minutes</option>
                          <option value="h">hours</option>
                          <option value="d">days</option>
                        </select>
                        <button type="submit" className="bg-chip hover:bg-chip-hover h-8 cursor-pointer rounded-full px-3 text-[12px] font-medium transition-colors duration-150">
                          Add
                        </button>
                      </span>
                    </form>
                  </div>
                )}
              </span>
            </span>
          </Prop>
        </section>

        {/* Rarely used options */}
        <Disclosure
          id={id("more")}
          title="More options"
          summary={moreSummary.length ? moreSummary.join(", ") : undefined}
          open={moreOpen}
          onToggle={() => setMoreOpen((o) => !o)}
        >
          <div className="flex flex-col gap-2">
            <Toggle
              label="Repeat until I react"
              description={
                telegramOn
                  ? "Sends again until you reply in Telegram or press Done."
                  : telegramPicked
                    ? "Needs Telegram to be set up: it's the only channel that sees your reply."
                    : "Needs Telegram: it's the only channel that sees your reply."
              }
              checked={f.nag && telegramOn}
              disabled={!telegramOn}
              onChange={(v) => set("nag", v)}
            />
            {f.nag && telegramOn && (
              <span className="text-text-soft flex flex-wrap items-center gap-1.5 text-[13px]">
                Every
                <NumField label="Minutes between repeats" value={f.nagEvery} onChange={(n) => set("nagEvery", n)} />
                minutes, at most
                <NumField label="Most repeats" value={f.nagMax} max={20} onChange={(n) => set("nagMax", n)} />
                times
              </span>
            )}
          </div>
          <Toggle
            label="Send during quiet hours"
            description={
              <>
                Otherwise it waits from <span className="num">{quiet.start}</span> until{" "}
                <span className="num">{quiet.end}</span>.
              </>
            }
            checked={f.alwaysSend}
            onChange={(v) => set("alwaysSend", v)}
          />
          <div className="flex min-w-0 items-center justify-between gap-4">
            <label htmlFor={id("tz")} className="text-text text-[14px]">
              Time zone
            </label>
            <QuietSelect id={id("tz")} value={f.tz} onChange={(v) => set("tz", v)} className="-mr-2">
              {timeZoneOptions.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </QuietSelect>
          </div>
        </Disclosure>

        {/* Message + link */}
        <section aria-labelledby={id("msg")} className="flex flex-col gap-2">
          <SectionTitle id={id("msg")}>Message</SectionTitle>
          <AutoTextarea
            aria-labelledby={id("msg")}
            value={f.message}
            onChange={(v) => set("message", v)}
            placeholder="Add a note that is sent with the reminder…"
            className={cn(box, "min-h-[38px] w-full text-[14px] leading-relaxed")}
          />
          <div className="flex min-h-8 flex-wrap items-center gap-1.5">
            {f.link && (
              <ValueChip removeLabel="Remove link" onRemove={() => set("link", null)}>
                <Link
                  href={LINK_HREF[f.link.type](f.link.id)}
                  className="max-w-[28ch] truncate no-underline hover:underline"
                  title={f.link.label}
                >
                  {f.link.label}
                </Link>
              </ValueChip>
            )}
            {linkEdit ? (
              <form
                className="flex flex-wrap items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!linkEdit.id) return;
                  const t = LINK_TYPES.find((x) => x.type === linkEdit.type)?.label ?? "Item";
                  set("link", { ...linkEdit, label: linkEdit.label.trim() || `${t} #${linkEdit.id}` });
                  setLinkEdit(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setLinkEdit(null);
                  }
                }}
              >
                <select
                  aria-label="Link type"
                  value={linkEdit.type}
                  onChange={(e) => setLinkEdit({ ...linkEdit, type: e.target.value as ReminderLink["type"] })}
                  className={cn(box, "h-8 py-0")}
                >
                  {LINK_TYPES.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Number"
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus
                  value={linkEdit.id || ""}
                  placeholder="Number"
                  onChange={(e) => setLinkEdit({ ...linkEdit, id: Number(e.target.value.replace(/[^\d]/g, "")) })}
                  className={cn(box, "num h-8 w-20 py-0")}
                />
                <input
                  aria-label="Label (optional)"
                  autoComplete="off"
                  value={linkEdit.label}
                  placeholder="Label (optional)"
                  onChange={(e) => setLinkEdit({ ...linkEdit, label: e.target.value })}
                  className={cn(box, "h-8 w-40 py-0")}
                />
                <PillButton type="submit" variant="soft" size="sm" disabled={!linkEdit.id}>
                  Link
                </PillButton>
                <PillButton type="button" variant="ghost" size="sm" onClick={() => setLinkEdit(null)}>
                  Cancel
                </PillButton>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setLinkEdit({ type: f.link?.type ?? "task", id: 0, label: "" })}
                className="text-muted hover:text-text hover:bg-card-hover -ml-1 inline-flex h-8 rounded-full cursor-pointer items-center gap-1 px-2.5 text-[13px] transition-colors duration-150"
              >
                <Plus size={14} aria-hidden />
                {f.link ? "Change link" : "Link a task, note, event or mail"}
              </button>
            )}
          </div>
        </section>

        {/* History */}
        <Disclosure
          id={id("log")}
          title="Delivery log"
          summary={
            detail.deliveries.length
              ? `${detail.deliveries.length} ${detail.deliveries.length === 1 ? "entry" : "entries"}`
              : "nothing sent yet"
          }
          open={logOpen}
          onToggle={() => setLogOpen((o) => !o)}
        >
          {detail.deliveries.length === 0 ? (
            <span className="text-muted text-[13px]">Nothing sent yet.</span>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {detail.deliveries.map((l) => {
                const at = new Date(l.at);
                return (
                  <li key={l.id} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 text-[13px]">
                    <time dateTime={l.at} className="text-blue num pt-px font-mono text-[11px]">
                      {fmt(at, { time: true })}
                    </time>
                    <span
                      className={cn(
                        "min-w-0 break-words",
                        l.status === "failed"
                          ? "text-bad"
                          : l.status === "retrying" || l.status === "fallback"
                            ? "text-blue"
                            : "text-text-soft",
                      )}
                    >
                      {l.text ?? `${l.kind} via ${l.channel ?? "unknown"}`}
                      {l.kind !== "action" && (
                        <span className="text-faint">
                          {" "}
                          ({l.status}
                          {l.attempts > 1 ? ` after ${l.attempts} tries` : ""})
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Disclosure>

        <p
          className="border-line text-faint m-0 border-t pt-4 text-[12px] leading-relaxed"
          title={`Created ${fmt(r.createdAt, { time: true })}, updated ${fmt(r.updatedAt, { time: true })}`}
        >
          Created <span className="num font-mono">{fmt(r.createdAt)}</span> by {ACTOR[r.createdBy] ?? r.createdBy}
          {new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime() > 60_000 && (
            <>
              {", "}edited <span className="num font-mono">{fmt(r.updatedAt, { time: true })}</span> by{" "}
              {ACTOR[r.updatedBy] ?? r.updatedBy}
            </>
          )}
        </p>
      </div>
    </div>
  );
}
