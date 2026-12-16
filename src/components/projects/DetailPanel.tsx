"use client";
// Task and milestone side panel (VITA-99, redesigned in the task-panel UX pass).
// Layout: code + close → title as an editable heading → one property list → description,
// checklist, links → one meta line and Delete at the bottom. Every change saves on its own.
import { useEffect, useLayoutEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Link2,
  Plus,
  SignalHigh,
  SignalLow,
  SignalMedium,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useFormatDate, useFormatTime } from "@/components/ui/date";
import { MarkdownField } from "./Markdown";
import {
  ACTOR_LABEL,
  MILESTONE_STATE_LABEL,
  STATUS_LABEL,
  TASK_STATUSES,
  dayInTz,
  dueInfo,
  timeInTz,
  type Actor,
  type Priority,
  type TaskStatus,
} from "@/server/projects/rules";
import {
  addChecklistAction,
  createTaskAction,
  deleteChecklistAction,
  deleteMilestoneAction,
  deleteTaskAction,
  linkTaskAction,
  restoreTaskAction,
  setMilestoneStatusAction,
  toggleChecklistAction,
  updateMilestoneAction,
  updateTaskAction,
  type ActionResult,
} from "@/app/(app)/projects/actions";
import { dueChipText, fmtEstimate, parseEstimate, PRIORITY_COLOR, PRIORITY_LABEL, viewNeedsYear } from "./format";
import { useToast } from "./Toast";
import { AgentRuns } from "@/components/agents/AgentRuns";
import { AgentMark } from "@/components/agents/AgentMark";
import { AgentPicker } from "@/components/agents/AgentPicker";
import { loadTeam } from "@/components/agents/useTeam";
import { AgentRunState } from "@/components/agents/AgentRunState";
import { announceRunsChanged } from "@/components/agents/runsChanged";
import { assignAgentToTaskAction } from "@/server/agents/actions";
import type { MilestoneItem, Option, Prefs, TaskDetail } from "./types";

/* ======================= building blocks ======================= */

/** Quiet inline control: no box at rest, a soft fill on hover, accent ring for the keyboard. */
const quiet =
  "rounded-lg px-2 h-8 text-[13px] bg-transparent hover:bg-chip transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent";

/** Bordered field for free text (description editor, checklist and link inputs). */
const box =
  "bg-ground border border-line rounded-xl text-text px-3 py-2 text-[13px] w-full outline-none focus:border-border-strong focus-visible:border-accent";

/** Description: own scroll after ~12 lines so the checklist stays near; markdown lists keep their bullets,
 *  task items (`- [ ]`) show a tickable box instead (PROJ-5). */
const descClass = cn(
  box,
  "max-h-[320px] overflow-y-auto overscroll-contain text-[14px] [&_ol]:list-decimal [&_ul]:list-disc",
  "[&_li.md-task]:-ml-4 [&_li.md-task]:list-none [&_li.md-task_input]:mr-1.5 [&_li.md-task_input]:size-[14px] [&_li.md-task_input]:cursor-pointer [&_li.md-task_input]:align-[-2px] [&_li.md-task_input]:accent-[#EDEBE6]",
);

/** Small section heading inside the panel (sentence case, ux-rules 3.1). */
function SectionTitle({ children, aside, id }: { children: React.ReactNode; aside?: React.ReactNode; id?: string }) {
  return (
    <div className="flex items-baseline justify-between">
      <h3 id={id} className="text-muted text-[12px] font-medium">
        {children}
      </h3>
      {aside && <span className="text-muted num text-[12px]">{aside}</span>}
    </div>
  );
}

/** One row of the property list: label left (fixed column), control right. */
function Prop({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  const Lbl = htmlFor ? "label" : "span";
  return (
    <div className="grid min-h-8 grid-cols-[92px_minmax(0,1fr)] items-start gap-2">
      <Lbl htmlFor={htmlFor} className="text-muted text-[13px] leading-8">
        {label}
      </Lbl>
      <div className="flex min-w-0 flex-wrap items-center gap-0.5">{children}</div>
    </div>
  );
}

/** Native select (keyboard + phone pickers for free) dressed as a quiet value with an icon. */
function QuietSelect({
  id,
  label,
  value,
  onChange,
  icon,
  disabled,
  title,
  className,
  children,
}: {
  id?: string;
  /** Accessible name when no <label htmlFor> points at the select. */
  label?: string;
  value: string;
  onChange: (v: string) => void;
  icon?: React.ReactNode;
  disabled?: boolean;
  title?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("group relative inline-flex max-w-full min-w-0 items-center", className)} title={title}>
      {icon && <span className="pointer-events-none absolute left-2 flex items-center">{icon}</span>}
      <select
        id={id}
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(quiet, "text-text max-w-full min-w-0 appearance-none truncate pr-7", icon ? "pl-7" : "pl-2")}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        size={14}
        className="text-faint pointer-events-none absolute right-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      />
    </span>
  );
}

type PickKind = "date" | "time" | "datetime-local";

/**
 * Date/time value shown in the user's format (Settings › Date format) with a native picker behind
 * it. Empty values read as a quiet "Set …" button, never as "tt.mm.jjjj" placeholders. Browsers
 * without `showPicker()` for this type get a visible input instead.
 */
export function PickValue({
  kind,
  value,
  text,
  empty,
  label,
  onPick,
  tone,
  title,
}: {
  kind: PickKind;
  /** Value in the input's own format ("2026-12-10", "14:30", "2026-12-10T14:30"); "" when unset. */
  value: string;
  /** Formatted value shown to the user. */
  text: string;
  /** Text of the empty button, e.g. "Set due date". */
  empty: string;
  /** Accessible name of the control, e.g. "Due date". */
  label: string;
  onPick: (v: string) => void;
  tone?: "accent";
  title?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [manual, setManual] = useState(false);

  if (manual)
    return (
      <input
        ref={(el) => el?.focus()}
        type={kind}
        defaultValue={value}
        aria-label={label}
        onBlur={(e) => {
          setManual(false);
          if (e.target.value !== value) onPick(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setManual(false);
          }
        }}
        className={cn(box, "num h-8 w-auto py-0")}
      />
    );

  return (
    <span className="relative inline-flex min-w-0">
      <button
        type="button"
        aria-label={value ? `${label}, ${text}` : empty}
        title={title}
        onClick={() => {
          const el = ref.current;
          try {
            if (!el || typeof el.showPicker !== "function") throw new Error("no picker");
            el.showPicker();
          } catch {
            setManual(true);
          }
        }}
        className={cn(quiet, "num inline-flex items-center truncate", tone === "accent" ? "text-accent" : value ? "text-text" : "text-muted")}
      >
        {value ? text : empty}
      </button>
      {/* Anchor for the native picker: invisible, not focusable, sits under the button. */}
      <input
        ref={ref}
        type={kind}
        tabIndex={-1}
        aria-hidden
        value={value}
        onChange={(e) => e.target.value !== value && onPick(e.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
      />
    </span>
  );
}

export function ClearButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="text-faint hover:text-text hover:bg-chip focus-visible:outline-accent inline-flex size-7 cursor-pointer items-center justify-center rounded-lg focus-visible:outline-2"
    >
      <X size={14} aria-hidden />
    </button>
  );
}

/** Title as the panel's heading: wraps like text, edits in place, Enter saves, Esc reverts. */
function TitleField({ value, label, onSave }: { value: string; label: string; onSave: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  // Server value changed (save, Claude via MCP): show it unless the user is typing.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el) el.value = value;
    fit();
  }, [value]);
  return (
    <textarea
      ref={ref}
      defaultValue={value}
      rows={1}
      aria-label={label}
      spellCheck={false}
      onInput={fit}
      onBlur={(e) => {
        const next = e.target.value.replace(/\s*\n\s*/g, " ").trim();
        if (!next) {
          e.target.value = value;
          fit();
        } else if (next !== value) onSave(next);
      }}
      onKeyDown={(e) => {
        // Leaving the title keeps focus in the panel (not <body>), so Tab goes on from here (PROJ-14).
        const leave = (el: HTMLTextAreaElement) => {
          const panel = el.closest<HTMLElement>("[data-detail-panel]");
          if (panel) panel.focus({ preventScroll: true });
          else el.blur();
        };
        if (e.key === "Enter") {
          e.preventDefault();
          leave(e.currentTarget);
        }
        if (e.key === "Escape") {
          e.stopPropagation();
          e.currentTarget.value = value;
          fit();
          leave(e.currentTarget);
        }
      }}
      className="font-display text-text hover:bg-card-hover [field-sizing:content] focus:bg-ground focus:border-line focus-visible:border-accent -mx-2 block w-[calc(100%+16px)] resize-none overflow-hidden rounded-xl border border-transparent bg-transparent px-2 py-1 text-[22px] leading-[1.25] font-light outline-none"
    />
  );
}

/** Panel chrome: right column (desktop) or bottom sheet (phone). Own scroll, focus kept inside. */
export function PanelShell({
  kind,
  code,
  onClose,
  returnFocus,
  children,
}: {
  kind: string;
  code: string;
  onClose: () => void;
  /** Selector of the element to focus on close when the opener is gone (the card or chip, PROJ-14). */
  returnFocus?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  // The element that had focus when the panel opened (a board card, a milestone), read once at mount.
  const [opener] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.activeElement as HTMLElement | null;
    return el && el !== document.body && !el.closest("[data-detail-panel]") ? el : null;
  });

  // Move focus into the panel when it opens; give it back to the opener when it closes.
  useEffect(() => {
    const panel = ref.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      // After this commit: the panel is gone from the DOM (and a following panel may have taken focus).
      // A timeout, not rAF: rAF doesn't run in a hidden tab, and focus must not stay on <body>.
      setTimeout(() => {
        if (document.querySelector("[data-detail-panel]")) return;
        const a = document.activeElement;
        if (a && a !== document.body) return;
        const target = opener?.isConnected ? opener : returnFocus ? document.querySelector<HTMLElement>(returnFocus) : null;
        target?.focus({ preventScroll: true });
      }, 0);
    };
  }, [opener, returnFocus]);

  // Tab and Shift+Tab cycle inside the panel.
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !ref.current) return;
    const els = [
      ...ref.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
      ),
    ].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!els.length) return;
    const first = els[0];
    const last = els[els.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === ref.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <aside
      ref={ref}
      data-detail-panel
      tabIndex={-1}
      aria-label={`${kind} ${code}`}
      onKeyDown={trap}
      className={cn(
        "bg-card flex flex-col overflow-y-auto overscroll-contain outline-none",
        // phone: bottom sheet
        "border-border fixed inset-x-0 bottom-0 z-40 max-h-[85dvh] rounded-t-[24px] border-t shadow-[0_-16px_40px_rgba(0,0,0,.5)]",
        // desktop: card column next to the board, same radius as the page cards
        "md:rounded-card md:static md:z-auto md:ml-6 md:max-h-full md:self-start md:w-[400px] md:shrink-0 md:border md:shadow-none",
      )}
    >
      <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-[#34342F] md:hidden" />
      <div className="bg-card sticky top-0 z-10 flex items-center justify-between px-6 pt-4 pb-2 md:pt-5">
        <span className="text-muted text-[12px]">
          {kind} <span className="num text-text-soft font-mono">{code}</span>
        </span>
        <button
          type="button"
          aria-label={`Close ${kind.toLowerCase()}`}
          title="Close (Esc)"
          onClick={onClose}
          className="text-muted hover:text-text hover:bg-chip focus-visible:outline-accent -mr-1.5 inline-flex size-8 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="flex flex-col gap-6 px-6 pb-6">{children}</div>
    </aside>
  );
}

function useSaver() {
  const [, start] = useTransition();
  const toast = useToast();
  return (fn: () => Promise<ActionResult>, onDone?: () => void) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) toast({ text: res.error, tone: "error" });
      else onDone?.();
    });
}

/** "you" / "Claude" / "the system" for the meta line. */
const actorName = (a: Actor) => (a === "user" ? "you" : a === "claude_mcp" ? "Claude" : ACTOR_LABEL[a].toLowerCase());

/** One quiet line: "Created 10.12. by you · edited 11.12. 09:14 by Claude" (one "·", ux-rules 3.3). */
function MetaLine({
  createdAt,
  createdBy,
  updatedAt,
  updatedBy,
  fmt,
}: {
  createdAt: string;
  createdBy: Actor;
  updatedAt: string;
  updatedBy: Actor;
  fmt: DateFmt;
}) {
  const edited = new Date(updatedAt).getTime() - new Date(createdAt).getTime() > 60_000;
  return (
    <p className="text-faint text-[12px] leading-relaxed" title={`Created ${fmt(createdAt, { time: true })}, updated ${fmt(updatedAt, { time: true })}`}>
      Created <span className="num">{fmt(createdAt)}</span> by {actorName(createdBy)}
      {edited && (
        <>
          {" · "}edited <span className="num">{fmt(updatedAt, { time: true })}</span> by {actorName(updatedBy)}
        </>
      )}
    </p>
  );
}

type DateFmt = (d: Date | string | null | undefined, opts?: { time?: boolean }) => string;

/** Formatter for one panel: prints the year everywhere once any date in the panel needs it (ux-rules 3.8). */
function usePanelFmt(dates: (string | null | undefined)[], tz: string): DateFmt {
  const base = useFormatDate();
  const key = dates.join("|");
  const always = useMemo(() => viewNeedsYear(key.split("|"), new Date(), tz), [key, tz]);
  return (d, opts) => base(d, { ...opts, year: always ? "always" : undefined });
}

const localDay = (iso: string | null, tz: string) => (iso ? dayInTz(new Date(iso), tz) : "");
const localTime = (iso: string | null, tz: string) => (iso ? timeInTz(new Date(iso), tz) : "");
const localDateTime = (iso: string | null, tz: string) => (iso ? `${localDay(iso, tz)}T${localTime(iso, tz)}` : "");
const fromLocalDateTime = (v: string) => (v ? v.replace("T", " ") : null);

const STATUS_ICON: Record<TaskStatus, React.ReactNode> = {
  backlog: <CircleDashed size={15} className="text-faint" aria-hidden />,
  todo: <Circle size={15} className="text-muted" aria-hidden />,
  in_progress: <CircleDot size={15} className="text-[#E0B567]" aria-hidden />,
  done: <CircleCheck size={15} className="text-ok" aria-hidden />,
};

const PRIORITY_ICON: Record<Priority, React.ReactNode> = {
  high: <SignalHigh size={15} style={{ color: PRIORITY_COLOR.high }} aria-hidden />,
  medium: <SignalMedium size={15} style={{ color: PRIORITY_COLOR.medium }} aria-hidden />,
  low: <SignalLow size={15} style={{ color: PRIORITY_COLOR.low }} aria-hidden />,
};

function DeleteButton({ onClick, children = "Delete" }: { onClick: () => void; children?: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-muted hover:text-accent hover:bg-chip focus-visible:outline-accent -ml-2 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] focus-visible:outline-2"
    >
      <Trash2 size={14} aria-hidden />
      {children}
    </button>
  );
}

/* ======================= Task ======================= */

export function TaskPanel({
  task,
  milestones,
  projects,
  prefs,
  onClose,
  agents,
}: {
  task: TaskDetail;
  milestones: Option[];
  projects: Option[];
  prefs: Prefs;
  onClose: () => void;
  /** Hermes agents on the project (VITA-154): null when Hermes is off and nothing is assigned. */
  agents?: { enabled: boolean; assignee: string | null } | null;
}) {
  const save = useSaver();
  const toast = useToast();
  const router = useRouter();
  const { tz } = prefs;
  const fmtTime = useFormatTime();
  const upd = (patch: Parameters<typeof updateTaskAction>[1]) => save(() => updateTaskAction(task.id, patch));
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const done = task.status === "done";
  const fmt = usePanelFmt([task.startDate, task.dueAt, task.reminder, task.completedAt, task.createdAt, task.updatedAt], tz);

  // Optimistic selects: the value changes at once, the server confirms in the background.
  const [status, setStatus] = useOptimistic(task.status);
  const [priority, setPriority] = useOptimistic(task.priority);
  const [agent, setAgent] = useOptimistic(agents?.assignee ?? null);
  const [, startOpt] = useTransition();
  const optimistic = (apply: () => void, patch: Parameters<typeof updateTaskAction>[1]) =>
    startOpt(async () => {
      apply();
      const res = await updateTaskAction(task.id, patch);
      if (!res.ok) toast({ text: res.error, tone: "error" });
    });

  const dueDay = localDay(task.dueAt, tz);
  const dueTime = task.dueHasTime ? localTime(task.dueAt, tz) : "";
  const saveDue = (day: string, time: string) => upd({ due: day ? (time ? `${day} ${time}` : day) : null });
  const due = task.dueAt
    ? dueInfo({ dueAt: new Date(task.dueAt), dueHasTime: task.dueHasTime, status: task.status, completedAt: null }, new Date(), tz)
    : null;
  // The date and time are already on the row: only say how it relates to today.
  const dueNote =
    due?.kind === "overdue"
      ? dueChipText(due, { dueAt: task.dueAt, dueHasTime: task.dueHasTime, completedAt: null }, fmt, fmtTime)
      : due?.kind === "today"
        ? "Today"
        : null;

  const del = () =>
    save(async () => {
      const res = await deleteTaskAction(task.id);
      if (res.ok) {
        onClose();
        const snap = res.data;
        toast({
          text: `Task "${task.title}" deleted`,
          action: { label: "Undo", onClick: () => save(() => restoreTaskAction(snap)) },
        });
      }
      return res;
    });

  // Moving the task to another project takes it off this board: say where it went, one click away.
  const moveToProject = (v: string) => {
    const projectId = Number(v) || null;
    const name = projects.find((p) => p.id === projectId)?.name;
    save(
      () => updateTaskAction(task.id, { projectId }),
      () => {
        onClose();
        toast({
          text: name ? `Moved to ${name}` : "Removed from the project",
          action: { label: "Open", onClick: () => router.push(projectId ? `/projects/${projectId}?task=${task.id}` : `/projects?task=${task.id}`) },
        });
      },
    );
  };

  const id = (s: string) => `task-${task.id}-${s}`;

  return (
    <PanelShell kind="Task" code={task.code} onClose={onClose} returnFocus={`[data-card-id="${task.id}"]`}>
      <TitleField value={task.title} label="Task title" onSave={(title) => upd({ title })} />

      <section aria-label="Properties" className="-mt-2 flex flex-col gap-0.5">
        <Prop label="Status" htmlFor={id("status")}>
          <QuietSelect
            id={id("status")}
            value={status}
            icon={STATUS_ICON[status]}
            onChange={(v) => optimistic(() => setStatus(v as TaskStatus), { status: v as TaskStatus })}
          >
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </QuietSelect>
          {task.startedAt && status === "in_progress" && (
            <span className="text-faint num text-[12px]" title={fmt(task.startedAt, { time: true })}>
              since {fmt(task.startedAt)}
            </span>
          )}
        </Prop>
        <Prop label="Priority" htmlFor={id("priority")}>
          <QuietSelect
            id={id("priority")}
            value={priority}
            icon={PRIORITY_ICON[priority]}
            onChange={(v) => optimistic(() => setPriority(v as Priority), { priority: v as Priority })}
          >
            {(["high", "medium", "low"] as const).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </QuietSelect>
        </Prop>
        <Prop label="Project" htmlFor={id("project")}>
          <QuietSelect id={id("project")} value={String(task.projectId ?? "")} onChange={moveToProject}>
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </QuietSelect>
        </Prop>
        {task.projectId != null && (
          <Prop label="Milestone" htmlFor={id("milestone")}>
            <QuietSelect
              id={id("milestone")}
              value={String(task.milestoneId ?? "")}
              onChange={(v) => upd({ milestoneId: Number(v) || null })}
              disabled={!milestones.length}
              title={!milestones.length ? "This project has no milestones yet" : undefined}
              className={!task.milestoneId ? "[&_select]:!text-muted" : undefined}
            >
              <option value="">{milestones.length ? "No milestone" : "No milestones yet"}</option>
              {milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </QuietSelect>
          </Prop>
        )}
        {task.projectId != null && agents && (
          <Prop label="Agent" htmlFor={id("agent")}>
            <AgentPicker
              projectId={task.projectId}
              mode="assign"
              value={agent}
              label={agent ? `Agent, ${agent}` : "Assign agent"}
              triggerId={id("agent")}
              triggerClassName={cn(quiet, "inline-flex max-w-full min-w-0 items-center gap-2", agent ? "text-text" : "text-muted")}
              onPick={(name) =>
                startOpt(async () => {
                  setAgent(name);
                  const res = await assignAgentToTaskAction(task.id, name);
                  if (!res.ok) return toast({ text: res.error, tone: "error" });
                  toast({ text: res.data.message, tone: res.data.run?.status === "failed" ? "error" : undefined });
                  announceRunsChanged(task.id);
                  void loadTeam(task.projectId!, true);
                  router.refresh();
                })
              }
              renderTrigger={() =>
                agent ? (
                  <>
                    <AgentMark name={agent} size={18} />
                    <span translate="no" className="truncate">
                      {agent}
                    </span>
                  </>
                ) : (
                  "Assign agent"
                )
              }
            />
            {agent && (
              <ClearButton
                label="Unassign agent"
                onClick={() =>
                  startOpt(async () => {
                    setAgent(null);
                    const res = await assignAgentToTaskAction(task.id, null);
                    if (!res.ok) return toast({ text: res.error, tone: "error" });
                    announceRunsChanged(task.id);
                    void loadTeam(task.projectId!, true);
                    router.refresh();
                  })
                }
              />
            )}
            {agent && <AgentRunState taskId={task.id} />}
          </Prop>
        )}
        <Prop label="Start">
          <PickValue
            kind="date"
            label="Start date"
            value={task.startDate ?? ""}
            text={fmt(task.startDate)}
            empty="Set start date"
            onPick={(v) => upd({ startDate: v || null })}
          />
          {task.startDate && <ClearButton label="Clear start date" onClick={() => upd({ startDate: null })} />}
        </Prop>
        <Prop label="Due">
          <PickValue
            kind="date"
            label="Due date"
            value={dueDay}
            text={fmt(task.dueAt)}
            empty="Set due date"
            tone={due?.kind === "overdue" ? "accent" : undefined}
            onPick={(v) => saveDue(v, v ? dueTime : "")}
          />
          {dueDay && (
            <PickValue
              kind="time"
              label="Due time"
              value={dueTime}
              text={dueTime ? fmtTime(task.dueAt) : ""}
              empty="Add time"
              tone={due?.kind === "overdue" ? "accent" : undefined}
              onPick={(v) => saveDue(dueDay, v)}
            />
          )}
          {dueDay && <ClearButton label="Clear due date" onClick={() => saveDue("", "")} />}
          {dueNote && <span className={cn("basis-full pl-2 text-[12px]", due?.kind === "overdue" ? "text-accent" : "text-muted")}>{dueNote}</span>}
        </Prop>
        {done && (
          <Prop label="Completed">
            <PickValue
              kind="datetime-local"
              label="Completed"
              value={localDateTime(task.completedAt, tz)}
              text={fmt(task.completedAt, { time: true })}
              empty="Set completion date"
              title="Set when the task moved to Done. Click to correct it."
              onPick={(v) => v && upd({ completedAt: fromLocalDateTime(v) })}
            />
          </Prop>
        )}
        <Prop label="Estimate" htmlFor={id("estimate")}>
          <input
            id={id("estimate")}
            key={`es-${task.estimateMinutes}`}
            defaultValue={fmtEstimate(task.estimateMinutes)}
            placeholder="Add estimate"
            autoComplete="off"
            aria-invalid={!!estimateError}
            aria-describedby={estimateError ? id("estimate-err") : undefined}
            onBlur={(e) => {
              try {
                const m = parseEstimate(e.target.value);
                setEstimateError(null);
                if (m !== task.estimateMinutes) upd({ estimateMinutes: m });
                else e.target.value = fmtEstimate(m);
              } catch (err) {
                setEstimateError((err as Error).message);
              }
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            title='For example "6 h", "90 min" or "1h 30m"'
            className={cn(
              quiet,
              "num text-text placeholder:text-muted w-[150px] cursor-text outline-none focus:bg-ground focus:ring-1 focus:ring-line",
            )}
          />
          {estimateError && (
            <span id={id("estimate-err")} role="alert" className="text-accent basis-full pl-2 text-[12px]">
              {estimateError}
            </span>
          )}
        </Prop>
        <Prop label="Reminder">
          <PickValue
            kind="datetime-local"
            label="Reminder"
            value={localDateTime(task.reminder, tz)}
            text={fmt(task.reminder, { time: true })}
            empty="Set reminder"
            title="Sent through your notification settings"
            onPick={(v) => upd({ reminder: fromLocalDateTime(v) })}
          />
          {task.reminder && <ClearButton label="Clear reminder" onClick={() => upd({ reminder: null })} />}
        </Prop>
      </section>

      <section aria-labelledby={id("desc")} className="flex flex-col gap-2">
        <SectionTitle id={id("desc")}>Description</SectionTitle>
        <MarkdownField
          key={`ds-${task.id}`}
          value={task.description ?? ""}
          onSave={(next) => upd({ description: next || null })}
          placeholder="Add a description…"
          className={descClass}
        />
      </section>

      <Checklist task={task} />
      <Links task={task} />
      {task.projectId && <TaskAgents projectId={task.projectId} taskId={task.id} assignee={agent} enabled={!!agents?.enabled} />}

      <footer className="border-line flex flex-col gap-2 border-t pt-4">
        <MetaLine createdAt={task.createdAt} createdBy={task.createdBy} updatedAt={task.updatedAt} updatedBy={task.updatedBy} fmt={fmt} />
        <div>
          <DeleteButton onClick={del}>Delete task</DeleteButton>
        </div>
      </footer>
    </PanelShell>
  );
}

/** Agent work on this task (VITA-154): composer and runs; hidden while Hermes is off and the task has none. */
function TaskAgents({ projectId, taskId, assignee, enabled }: { projectId: number; taskId: number; assignee: string | null; enabled: boolean }) {
  return (
    <AgentRuns
      projectId={projectId}
      taskId={taskId}
      assignee={assignee}
      // Hermes on: show the section (with a loading skeleton) at once instead of popping in.
      hideWhenEmpty={!enabled}
      frame={(body) => (
        <section aria-labelledby={`task-${taskId}-agents`} className="flex flex-col gap-2">
          <SectionTitle id={`task-${taskId}-agents`}>Agent work</SectionTitle>
          {body}
        </section>
      )}
    />
  );
}

function Checklist({ task }: { task: TaskDetail }) {
  const save = useSaver();
  const [items, setOpt] = useOptimistic(task.checklist, (xs, a: { id: number; done?: boolean; remove?: boolean }) =>
    a.remove ? xs.filter((x) => x.id !== a.id) : xs.map((x) => (x.id === a.id ? { ...x, done: !!a.done } : x)),
  );
  const [text, setText] = useState("");
  const [, start] = useTransition();
  const done = items.filter((i) => i.done).length;
  const hid = `task-${task.id}-checklist`;
  return (
    <section aria-labelledby={hid} className="flex flex-col gap-1">
      <SectionTitle id={hid} aside={items.length ? `${done} of ${items.length}` : undefined}>
        Checklist
      </SectionTitle>
      <ul className="flex flex-col">
        {items.map((i) => (
          <li key={i.id} className="group hover:bg-card-hover -mx-2 flex items-start gap-1 rounded-lg px-2">
            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 py-1.5 text-[13px]">
              <input
                type="checkbox"
                checked={i.done}
                onChange={(e) => {
                  const d = e.target.checked;
                  start(async () => {
                    setOpt({ id: i.id, done: d });
                    await toggleChecklistAction(i.id, d);
                  });
                }}
                className="mt-[2px] h-[15px] w-[15px] shrink-0 cursor-pointer accent-[#EDEBE6]"
              />
              <span className={cn("min-w-0 break-words", i.done ? "text-muted line-through" : "text-text")}>{i.text}</span>
            </label>
            <button
              type="button"
              aria-label={`Remove ${i.text}`}
              title="Remove"
              onClick={() =>
                start(async () => {
                  setOpt({ id: i.id, remove: true });
                  await deleteChecklistAction(i.id);
                })
              }
              className="text-faint hover:text-accent focus-visible:outline-accent mt-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 [@media(hover:none)]:opacity-100"
            >
              <X size={13} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="relative -mx-2">
        <Plus size={14} aria-hidden className="text-faint pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim()) {
              const t = text.trim();
              setText("");
              save(() => addChecklistAction(task.id, t));
            }
          }}
          placeholder="Add item…"
          aria-label="Add checklist item, Enter saves"
          autoComplete="off"
          className={cn(quiet, "text-text placeholder:text-muted w-full cursor-text !pl-8 outline-none focus:bg-ground focus:ring-1 focus:ring-line")}
        />
      </div>
    </section>
  );
}

const LINK_KINDS = [
  { value: "event", label: "Calendar event" },
  { value: "mail", label: "Mail" },
  { value: "news", label: "News item" },
  { value: "book", label: "Book" },
] as const;

function Links({ task }: { task: TaskDetail }) {
  const save = useSaver();
  const [kind, setKind] = useState<"mail" | "event" | "news" | "book">("event");
  const [target, setTarget] = useState("");
  const hid = `task-${task.id}-links`;
  const add = () => target && save(() => linkTaskAction(task.id, kind, Number(target)), () => setTarget(""));
  return (
    <section aria-labelledby={hid} className="flex flex-col gap-1">
      <SectionTitle id={hid}>Linked</SectionTitle>
      {task.links.length > 0 && (
        <ul className="flex flex-col">
          {task.links.map((l) => (
            <li key={`${l.kind}-${l.id}`} className="group hover:bg-card-hover -mx-2 flex min-h-8 items-center gap-2 rounded-lg px-2 text-[13px]">
              {l.href ? (
                <Link href={l.href} title={l.label} className="text-text-soft min-w-0 flex-1 truncate no-underline hover:underline">
                  {l.label}
                </Link>
              ) : (
                <span title={l.label} className="text-text-soft min-w-0 flex-1 truncate">
                  {l.label}
                </span>
              )}
              <button
                type="button"
                aria-label={`Unlink ${l.label}`}
                title="Unlink"
                onClick={() => save(() => linkTaskAction(task.id, l.kind, null))}
                className="text-faint hover:text-accent focus-visible:outline-accent inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 [@media(hover:none)]:opacity-100"
              >
                <X size={13} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-1">
        <QuietSelect label="Link type" value={kind} onChange={(v) => setKind(v as typeof kind)} className="-ml-2 shrink-0" icon={<Plus size={14} className="text-faint" aria-hidden />}>
          {LINK_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </QuietSelect>
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value.replace(/\D/g, ""))}
          placeholder="Number, e.g. 12…"
          inputMode="numeric"
          autoComplete="off"
          aria-label={`${LINK_KINDS.find((k) => k.value === kind)?.label} number, Enter links it`}
          className={cn(quiet, "num text-text placeholder:text-muted min-w-0 flex-1 cursor-text outline-none focus:bg-ground focus:ring-1 focus:ring-line")}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        {target && (
          <button type="button" onClick={add} className={cn(quiet, "text-text shrink-0")}>
            Link
          </button>
        )}
      </div>
    </section>
  );
}

/* ======================= Milestone ======================= */

export function MilestonePanel({
  milestone,
  projectName,
  tasks,
  otherTasks = [],
  prefs,
  onClose,
  onOpenTask,
}: {
  milestone: MilestoneItem;
  projectName: string;
  tasks: { id: number; title: string; status: TaskStatus }[];
  /** The project's tasks outside this milestone (to link one, PROJ-4). */
  otherTasks?: { id: number; title: string; status: TaskStatus; milestoneName?: string | null }[];
  prefs: Prefs;
  onClose: () => void;
  onOpenTask: (id: number) => void;
}) {
  const save = useSaver();
  const m = milestone;
  const { tz } = prefs;
  const upd = (patch: Parameters<typeof updateMilestoneAction>[1]) => save(() => updateMilestoneAction(m.id, patch));
  const done = tasks.filter((t) => t.status === "done").length;
  const late = m.state === "late";
  const statusValue = m.state;
  const fmt = usePanelFmt([m.startDate, m.targetDate, m.completedAt, m.reminder, m.createdAt, m.updatedAt], tz);
  const sid = `ms-${m.id}-status`;
  const tid = `ms-${m.id}-tasks`;
  const did = `ms-${m.id}-desc`;
  return (
    <PanelShell kind="Milestone" code={m.code} onClose={onClose} returnFocus={`[data-ms-id="${m.id}"]`}>
      <TitleField value={m.name} label="Milestone name" onSave={(name) => upd({ name })} />

      <section aria-label="Properties" className="-mt-2 flex flex-col gap-0.5">
        <Prop label="Status" htmlFor={sid}>
          <QuietSelect
            id={sid}
            value={statusValue}
            icon={late ? <CircleDot size={15} className="text-accent" aria-hidden /> : STATUS_ICON[statusValue === "planned" ? "todo" : (statusValue as "in_progress" | "done")]}
            onChange={(v) => save(() => setMilestoneStatusAction(m.id, v as "planned" | "in_progress" | "done"))}
            className={late ? "[&_select]:!text-accent" : undefined}
          >
            {/* The state comes from the dates; only offer changes that really happen (PROJ-1/2). */}
            <option value={statusValue} disabled>
              {late ? `Late by ${m.lateDays} ${m.lateDays === 1 ? "day" : "days"}` : MILESTONE_STATE_LABEL[m.state]}
            </option>
            {m.state === "planned" && <option value="in_progress">Start today</option>}
            {m.state !== "done" && <option value="done">Mark done</option>}
            {m.state === "done" && <option value="planned">Reopen</option>}
          </QuietSelect>
          {late && (
            <span className="text-muted basis-full pl-2 text-[12px]">
              The target date has passed. Move it or mark the milestone done.
            </span>
          )}
        </Prop>
        <Prop label="Project">
          <span className="text-text-soft truncate px-2 text-[13px]" title={projectName}>
            {projectName}
          </span>
        </Prop>
        <Prop label="Start">
          <PickValue kind="date" label="Start date" value={m.startDate ?? ""} text={fmt(m.startDate)} empty="Set start date" onPick={(v) => upd({ startDate: v || null })} />
          {m.startDate && <ClearButton label="Clear start date" onClick={() => upd({ startDate: null })} />}
        </Prop>
        <Prop label="Target">
          <PickValue
            kind="date"
            label="Target date"
            value={m.targetDate ?? ""}
            text={fmt(m.targetDate)}
            empty="Set target date"
            tone={late ? "accent" : undefined}
            onPick={(v) => upd({ targetDate: v || null })}
          />
          {m.targetDate && <ClearButton label="Clear target date" onClick={() => upd({ targetDate: null })} />}
        </Prop>
        {m.completedAt && (
          <Prop label="Completed">
            <PickValue
              kind="datetime-local"
              label="Completed"
              value={localDateTime(m.completedAt, tz)}
              text={fmt(m.completedAt, { time: true })}
              empty="Set completion date"
              onPick={(v) => upd({ completedAt: fromLocalDateTime(v) })}
            />
          </Prop>
        )}
        <Prop label="Reminder">
          <PickValue
            kind="datetime-local"
            label="Reminder"
            value={localDateTime(m.reminder, tz)}
            text={fmt(m.reminder, { time: true })}
            empty="Set reminder"
            title="Sent through your notification settings"
            onPick={(v) => upd({ reminder: fromLocalDateTime(v) })}
          />
          {m.reminder && <ClearButton label="Clear reminder" onClick={() => upd({ reminder: null })} />}
        </Prop>
      </section>

      <section aria-labelledby={did} className="flex flex-col gap-2">
        <SectionTitle id={did}>Description</SectionTitle>
        <MarkdownField
          key={`d-${m.id}`}
          value={m.description ?? ""}
          onSave={(next) => upd({ description: next || null })}
          placeholder="Add a description…"
          className={descClass}
        />
      </section>

      <section aria-labelledby={tid} className="flex flex-col gap-1">
        <SectionTitle id={tid} aside={tasks.length ? `${done} of ${tasks.length} done` : undefined}>
          Tasks
        </SectionTitle>
        {tasks.length === 0 && <p className="text-muted text-[13px]">No tasks yet. Add one or link an existing task.</p>}
        <ul className="flex flex-col">
          {tasks.map((t) => (
            <li key={t.id} className="group hover:bg-card-hover -mx-2 flex items-center gap-1 rounded-lg pr-1">
              <button
                type="button"
                onClick={() => onOpenTask(t.id)}
                className="focus-visible:outline-accent flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] focus-visible:outline-2"
              >
                {STATUS_ICON[t.status]}
                <span className={cn("min-w-0 flex-1 truncate", t.status === "done" ? "text-muted line-through" : "text-text")} title={t.title}>
                  {t.title}
                </span>
                <span className="text-faint shrink-0 text-[12px]">{STATUS_LABEL[t.status]}</span>
              </button>
              <button
                type="button"
                aria-label={`Remove ${t.title} from this milestone`}
                title="Remove from milestone"
                onClick={() => save(() => updateTaskAction(t.id, { milestoneId: null }))}
                className="text-faint hover:text-accent focus-visible:outline-accent inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 [@media(hover:none)]:opacity-100"
              >
                <X size={13} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <MilestoneTaskAdder milestoneId={m.id} projectId={m.projectId} otherTasks={otherTasks} />
      </section>

      <footer className="border-line flex flex-col gap-2 border-t pt-4">
        <MetaLine createdAt={m.createdAt} createdBy={m.createdBy} updatedAt={m.updatedAt} updatedBy={m.updatedBy} fmt={fmt} />
        <div>
          <DeleteMilestone id={m.id} name={m.name} onDone={onClose} />
        </div>
      </footer>
    </PanelShell>
  );
}

/** New task in this milestone (Enter saves) or an existing project task moved into it (PROJ-4). */
function MilestoneTaskAdder({
  milestoneId,
  projectId,
  otherTasks,
}: {
  milestoneId: number;
  projectId: number;
  otherTasks: { id: number; title: string; status: TaskStatus; milestoneName?: string | null }[];
}) {
  const save = useSaver();
  const [text, setText] = useState("");
  const open = otherTasks.filter((t) => t.status !== "done");
  const done = otherTasks.filter((t) => t.status === "done");
  const label = (t: (typeof otherTasks)[number]) => (t.milestoneName ? `${t.title} (${t.milestoneName})` : t.title);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="relative -mx-2">
        <Plus size={14} aria-hidden className="text-faint pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim()) {
              const title = text.trim();
              setText("");
              save(() => createTaskAction({ title, projectId, milestoneId, status: "todo" }));
            }
          }}
          placeholder="Add task…"
          aria-label="New task in this milestone, Enter saves"
          autoComplete="off"
          className={cn(quiet, "text-text placeholder:text-muted w-full cursor-text !pl-8 outline-none focus:bg-ground focus:ring-1 focus:ring-line")}
        />
      </div>
      {otherTasks.length > 0 && (
        <QuietSelect
          label="Link an existing task to this milestone"
          value=""
          onChange={(v) => v && save(() => updateTaskAction(Number(v), { milestoneId }))}
          className="-ml-2"
          icon={<Link2 size={14} className="text-faint" aria-hidden />}
        >
          <option value="">Link existing task…</option>
          {open.length > 0 && (
            <optgroup label="Open">
              {open.map((t) => (
                <option key={t.id} value={t.id}>
                  {label(t)}
                </option>
              ))}
            </optgroup>
          )}
          {done.length > 0 && (
            <optgroup label="Done">
              {done.map((t) => (
                <option key={t.id} value={t.id}>
                  {label(t)}
                </option>
              ))}
            </optgroup>
          )}
        </QuietSelect>
      )}
    </div>
  );
}

function DeleteMilestone({ id, name, onDone }: { id: number; name: string; onDone: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const save = useSaver();
  return confirm ? (
    <span className="flex h-8 items-center gap-3 text-[13px]" role="group" aria-label="Confirm delete">
      Delete “{name}”?
      <button type="button" autoFocus onClick={() => save(() => deleteMilestoneAction(id), onDone)} className="text-accent cursor-pointer underline">
        Delete
      </button>
      <button type="button" onClick={() => setConfirm(false)} className="text-muted hover:text-text cursor-pointer">
        Keep
      </button>
    </span>
  ) : (
    <DeleteButton onClick={() => setConfirm(true)}>Delete milestone</DeleteButton>
  );
}
