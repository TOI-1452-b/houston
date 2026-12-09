"use client";
import { useCallback, useEffect, useMemo, useOptimistic, useState, useSyncExternalStore, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import {
  MILESTONE_STATE_LABEL,
  PROJECT_STATUS_LABEL,
  STATUS_LABEL,
  dayInTz,
  statusTimestamps,
  weekRange,
  type TaskStatus,
} from "@/server/projects/rules";
import { createMilestoneAction, createTaskAction, loadActivityAction, moveTaskAction, setActivityOpenAction } from "@/app/(app)/projects/actions";
import { PageTitle, ScrollArea } from "@/components/ui/layout";
import { useFormatDate, useFormatTime } from "@/components/ui/date";

type ActivityRow = { id: number; text: string; createdAt: string; actorLabel: string };
import { Board } from "./Board";
import { MilestonePanel, TaskPanel } from "./DetailPanel";
import { isRoutine, viewNeedsYear } from "./format";
import { useToast } from "./Toast";
import type { BoardTask, Option, Prefs, ProjectDetail, TaskDetail } from "./types";

type Move = { id: number; status: TaskStatus; index: number; now: string };

/** Applies a board move to the task list: renumbers the old and the new column. */
function applyMove(tasks: BoardTask[], m: Move): BoardTask[] {
  const t = tasks.find((x) => x.id === m.id);
  if (!t) return tasks;
  const ts = statusTimestamps(
    t.status,
    m.status,
    { startedAt: t.startedAt ? new Date(t.startedAt) : null, completedAt: t.completedAt ? new Date(t.completedAt) : null },
    new Date(m.now),
  );
  const moved: BoardTask = {
    ...t,
    status: m.status,
    startedAt: ts.startedAt?.toISOString() ?? null,
    completedAt: ts.completedAt?.toISOString() ?? null,
  };
  const byPos = (a: BoardTask, b: BoardTask) => a.position - b.position || a.id - b.id;
  const target = tasks.filter((x) => x.status === m.status && x.id !== m.id).sort(byPos);
  target.splice(Math.max(0, Math.min(target.length, m.index)), 0, moved);
  const pos = new Map(target.map((x, i) => [x.id, i]));
  const old = tasks.filter((x) => x.status === t.status && x.id !== m.id).sort(byPos);
  if (t.status !== m.status) old.forEach((x, i) => pos.set(x.id, i));
  return tasks.map((x) => (x.id === m.id ? { ...moved, position: pos.get(x.id)! } : pos.has(x.id) ? { ...x, position: pos.get(x.id)! } : x));
}

type Filters = { milestone: string; priority: string; due: string; claude: boolean };

export function ProjectView({
  data,
  selectedTask,
  selectedMilestoneId,
  projects,
  prefs,
  activityOpen: activityOpenInitial,
  serverNow,
  titleActions,
}: {
  data: ProjectDetail;
  selectedTask: TaskDetail | null;
  selectedMilestoneId: number | null;
  projects: Option[];
  prefs: Prefs;
  activityOpen: boolean;
  serverNow: string;
  /** Page actions for the title row (VITA-140: never in the global header). */
  titleActions?: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [, start] = useTransition();
  const now = useMemo(() => new Date(serverNow), [serverNow]);
  const { project, summary, kpis } = data;
  const [tasks, addMove] = useOptimistic(data.tasks, applyMove);
  const [filters, setFilters] = useState<Filters>({ milestone: "", priority: "", due: "", claude: false });
  const [activityOpen, setActivityOpen] = useState(activityOpenInitial);
  const [newMs, setNewMs] = useState<string | null>(null);
  const fmtBase = useFormatDate();
  const fmtTime = useFormatTime();
  // One year style for the whole board view (ux-rules 3.8).
  const yearAlways = viewNeedsYear(
    [
      data.kpis.due,
      ...data.milestones.flatMap((m) => [m.startDate, m.targetDate, m.completedAt]),
      ...data.tasks.flatMap((t) => [t.status === "done" ? t.completedAt : t.dueAt]),
    ],
    now,
    prefs.tz,
  );
  const fmt: typeof fmtBase = useCallback(
    (d, opts) => fmtBase(d, { ...opts, year: yearAlways ? "always" : opts?.year }),
    [fmtBase, yearAlways],
  );
  const showHint = useFirstVisit("projects.boardHintSeen");

  const select = useCallback(
    (q: string | null) => router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false }),
    [router, pathname],
  );
  const close = useCallback(() => select(null), [select]);
  const selectedId = selectedTask?.id ?? null;

  // Esc closes the panel (dialogs and drags stop the event first).
  useEffect(() => {
    if (!selectedTask && !selectedMilestoneId) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      close();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [selectedTask, selectedMilestoneId, close]);

  const today = dayInTz(now, prefs.tz);
  const [wStart, wEnd] = weekRange(today);
  const visible = useCallback(
    (t: BoardTask) => {
      if (filters.milestone === "none" ? t.milestoneId != null : filters.milestone && String(t.milestoneId) !== filters.milestone) return false;
      if (filters.priority && t.priority !== filters.priority) return false;
      if (filters.claude && t.createdBy !== "claude_mcp") return false;
      if (filters.due) {
        if (!t.dueAt || t.status === "done") return false;
        const d = dayInTz(new Date(t.dueAt), prefs.tz);
        const overdue = d < today || (t.dueHasTime && new Date(t.dueAt) < now);
        if (filters.due === "overdue" && !overdue) return false;
        if (filters.due === "week" && !(d >= wStart && d <= wEnd)) return false;
      }
      return true;
    },
    [filters, prefs.tz, today, now, wStart, wEnd],
  );

  /** Board index (among visible cards) -> position in the full column. */
  const toColumnPosition = (id: number, status: TaskStatus, index: number) => {
    const full = tasks.filter((t) => t.status === status && t.id !== id).sort((a, b) => a.position - b.position || a.id - b.id);
    const vis = full.filter(visible);
    if (index < vis.length) return full.indexOf(vis[index]);
    return vis.length ? full.indexOf(vis[vis.length - 1]) + 1 : full.length;
  };

  const move = (id: number, status: TaskStatus, index: number) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    const position = toColumnPosition(id, status, index);
    const fromPos = tasks
      .filter((x) => x.status === t.status && x.id !== id)
      .sort((a, b) => a.position - b.position || a.id - b.id)
      .filter((x) => x.position < t.position).length;
    start(async () => {
      addMove({ id, status, index: position, now: new Date().toISOString() });
      const res = await moveTaskAction(id, status, position);
      if (!res.ok) return toast({ text: res.error, tone: "error" });
      if (status !== t.status)
        toast({
          text: `Moved to ${STATUS_LABEL[status]}`,
          action: {
            label: "Undo",
            onClick: () =>
              start(async () => {
                addMove({ id, status: t.status, index: fromPos, now: new Date().toISOString() });
                await moveTaskAction(id, t.status, fromPos);
              }),
          },
        });
    });
  };

  const add = async (status: TaskStatus, title: string) => {
    const res = await createTaskAction({ title, status, projectId: project.id, milestoneId: filters.milestone && filters.milestone !== "none" ? Number(filters.milestone) : null });
    if (!res.ok) toast({ text: res.error, tone: "error" });
    return res.ok;
  };

  const addMilestone = async (name: string) => {
    const res = await createMilestoneAction(project.id, { name });
    if (!res.ok) return toast({ text: res.error, tone: "error" });
    setNewMs(null);
    select(`ms=${(res.data as { id: number }).id}`);
  };

  const toggleActivity = () => {
    const next = !activityOpen;
    setActivityOpen(next);
    void setActivityOpenAction(next);
  };

  const atRisk = project.status === "at_risk";
  const openCount = tasks.filter((t) => t.status !== "done").length;
  const selectedMs = selectedMilestoneId ? data.milestones.find((m) => m.id === selectedMilestoneId) : null;
  const msOptions = data.milestones.map((m) => ({ id: m.id, name: m.name }));
  const lastAct = data.activity[0];
  const [moreActivity, setMoreActivity] = useState<{ forKey: string; rows: ActivityRow[] } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Extra pages reset whenever the server sends a fresh list (new activity).
  const activityKey = `${data.project.id}:${data.activityCount}:${data.activity[0]?.id ?? 0}`;
  const activityRows: ActivityRow[] = moreActivity?.forKey === activityKey ? moreActivity.rows : data.activity;
  const loadMoreActivity = async () => {
    setLoadingMore(true);
    const res = await loadActivityAction(data.project.id, activityRows.length + 50);
    setLoadingMore(false);
    if (res.ok) setMoreActivity({ forKey: activityKey, rows: res.data as unknown as ActivityRow[] });
  };

  return (
    <div className="flex h-full min-h-0">
      <div data-scroll-root className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto pb-16">
        <PageTitle
          title={project.name}
          actions={titleActions}
          summary={
            <>
              <span className={cn(atRisk && "text-accent")}>
                {PROJECT_STATUS_LABEL[project.status]}
                {summary.behindDays > 0 && `, ${summary.behindDays} ${summary.behindDays === 1 ? "day" : "days"} behind`}
                {project.archivedAt && ", archived"}
              </span>
              {" · "}
              {[
                !isRoutine(project.status) && kpis.progress != null ? `${kpis.progress}% done` : null,
                `${openCount} open ${openCount === 1 ? "task" : "tasks"}`,
                kpis.due ? `due ${fmt(kpis.due)}` : null,
              ]
                .filter(Boolean)
                .join(", ")}
              {project.description && (
                <>
                  <br />
                  {project.description}
                </>
              )}
            </>
          }
        />

        {/* Milestones */}
        <section aria-label="Milestones" className="bg-card border-border flex flex-col gap-3 rounded-[24px] border px-6 py-[22px]">
          <div className="flex items-center justify-between">
            <h2 className="tile-title m-0">Milestones</h2>
            {newMs == null ? (
              <button onClick={() => setNewMs("")} className="text-muted hover:text-text hover:bg-chip flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] transition-colors">
                <span aria-hidden className="text-[15px] leading-none">+</span>
                Add milestone
              </button>
            ) : (
              <input
                autoFocus
                value={newMs}
                onChange={(e) => setNewMs(e.target.value)}
                onBlur={() => !newMs.trim() && setNewMs(null)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setNewMs(null);
                  }
                  if (e.key === "Enter" && newMs.trim()) void addMilestone(newMs.trim());
                }}
                placeholder="Milestone name, Enter saves"
                aria-label="New milestone name"
                className="bg-ground border-line text-text w-[240px] rounded-xl border px-3 py-1.5 text-[13px] outline-none"
              />
            )}
          </div>
          {data.milestones.length === 0 ? (
            <span className="text-muted border-line border-t pt-3.5 text-sm">No milestones yet. Add the first one to track progress.</span>
          ) : (
            <div className="border-line -mx-2 flex snap-x gap-1.5 overflow-x-auto overscroll-x-contain border-t px-2 pt-3.5 sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(176px,1fr))] sm:px-0">
              {data.milestones.map((m) => {
                const sel = selectedMilestoneId === m.id;
                const late = m.state === "late";
                const isDone = m.state === "done";
                const planned = m.state === "planned";
                // One short state line; "planned" needs none (the hollow dot says it).
                const stateText = isDone
                  ? m.completedAt
                    ? `Done ${fmt(m.completedAt)}`
                    : "Done"
                  : late
                    ? `${m.lateDays} ${m.lateDays === 1 ? "day" : "days"} late`
                    : m.state === "in_progress"
                      ? `${m.tasksDone} of ${m.tasksTotal} tasks done`
                      : "";
                const range =
                  m.startDate && m.targetDate
                    ? `${fmt(m.startDate)} – ${fmt(m.targetDate)}`
                    : m.targetDate
                      ? `Due ${fmt(m.targetDate)}`
                      : m.startDate
                        ? `From ${fmt(m.startDate)}`
                        : "No dates";
                return (
                  <button
                    key={m.id}
                    onClick={() => select(`ms=${m.id}`)}
                    aria-label={`Edit milestone ${m.name}${stateText ? `, ${stateText}` : `, ${MILESTONE_STATE_LABEL[m.state].toLowerCase()}`}`}
                    aria-current={sel || undefined}
                    className={cn("flex w-[176px] shrink-0 cursor-pointer snap-start flex-col gap-1 rounded-xl px-2 py-1.5 text-left hover:bg-[#1C1C1B] sm:w-auto", sel && "bg-chip")}
                  >
                    <span
                      className="box-border h-3 w-3 rounded-full border-[1.5px]"
                      style={{
                        background: isDone ? "#EDEBE6" : late ? "#F08A6E" : m.state === "in_progress" ? "#9B9890" : "#161615",
                        borderColor: planned ? "#6E6D68" : late ? "#F08A6E" : m.state === "in_progress" ? "#9B9890" : "#EDEBE6",
                      }}
                    />
                    <span title={m.name} className={cn("line-clamp-2 text-[13px]", planned ? "text-muted" : late ? "text-accent" : "text-text")}>
                      {m.name}
                    </span>
                    <span className="text-muted num text-[12px] whitespace-nowrap">{range}</span>
                    {stateText && <span className={cn("text-[12px]", late ? "text-accent" : "text-faint")}>{stateText}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Board */}
        <section aria-label="Board" className="bg-card border-border flex flex-col gap-3 rounded-[24px] border px-6 pt-[22px] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="tile-title m-0">Board</h2>
            {(showHint || tasks.length === 0) && (
              <span className="text-muted text-[12px]">
                {tasks.length === 0 ? "No tasks yet. Use Add task in a column to start." : "Drag cards between columns, click one to open it."}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect
              label="Milestone"
              value={filters.milestone}
              onChange={(v) => setFilters({ ...filters, milestone: v })}
              options={[{ value: "", label: "All milestones" }, ...data.milestones.map((m) => ({ value: String(m.id), label: m.name })), { value: "none", label: "No milestone" }]}
            />
            <FilterSelect
              label="Priority"
              value={filters.priority}
              onChange={(v) => setFilters({ ...filters, priority: v })}
              options={[
                { value: "", label: "Any priority" },
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" },
              ]}
            />
            <FilterSelect
              label="Due"
              value={filters.due}
              onChange={(v) => setFilters({ ...filters, due: v })}
              options={[
                { value: "", label: "Any due" },
                { value: "overdue", label: "Overdue" },
                { value: "week", label: "This week" },
              ]}
            />
            <button
              aria-pressed={filters.claude}
              onClick={() => setFilters({ ...filters, claude: !filters.claude })}
              className={cn(
                "h-8 cursor-pointer rounded-full border px-3 text-[12px] transition-colors",
                filters.claude ? "bg-text text-ground border-text" : "border-line text-muted hover:text-text",
              )}
            >
              ✦ Created by Claude
            </button>
            {(filters.milestone || filters.priority || filters.due || filters.claude) && (
              <button onClick={() => setFilters({ milestone: "", priority: "", due: "", claude: false })} className="text-muted hover:text-text h-8 cursor-pointer px-1 text-[12px] underline">
                Clear filters
              </button>
            )}
          </div>
          <Board yearAlways={yearAlways} tasks={tasks} visible={visible} selectedId={selectedId} tz={prefs.tz} now={now} onOpen={(id) => select(`task=${id}`)} onMove={move} onAdd={add} />
        </section>

        {/* Activity */}
        <section aria-label="Activity" className="bg-card border-border flex flex-col gap-1 rounded-[24px] border px-6 py-3.5">
          <button
            onClick={toggleActivity}
            aria-expanded={activityOpen}
            aria-controls="project-activity"
            className="flex cursor-pointer items-center justify-between py-1.5 text-left"
          >
            <span className="flex flex-wrap items-center gap-2.5">
              <h2 className="tile-title m-0">Activity</h2>
              <span className="text-muted text-[12px]">
                {data.activityCount} {data.activityCount === 1 ? "entry" : "entries"}
                {lastAct && `, last ${relDay(lastAct.createdAt, today, fmt, fmtTime, prefs.tz)}`}
              </span>
            </span>
            <span className="text-muted text-[12px]">{activityOpen ? "Hide" : "Show"}</span>
          </button>
          {activityOpen && (
            <div id="project-activity">
              <ScrollArea maxHeight={220} label="Activity entries">
                {activityRows.map((a) => (
                  <div key={a.id} className="flex gap-4 border-t border-[#1E1E1C] py-2.5">
                    <span className="text-muted num w-[110px] shrink-0 font-mono text-[11px]">{cap(relDay(a.createdAt, today, fmt, fmtTime, prefs.tz))}</span>
                    <span className="flex-1 text-[13px]">{a.text}</span>
                    <span className="text-muted shrink-0 text-[12px]">{a.actorLabel}</span>
                  </div>
                ))}
                {data.activityCount > activityRows.length && (
                  <button
                    type="button"
                    onClick={loadMoreActivity}
                    disabled={loadingMore}
                    className="text-muted hover:text-text block w-full cursor-pointer border-t border-[#1E1E1C] py-2.5 text-left text-[12px]"
                  >
                    {loadingMore ? "Loading…" : `Load ${data.activityCount - activityRows.length} older entries`}
                  </button>
                )}
              </ScrollArea>
            </div>
          )}
        </section>
      </div>

      {selectedTask && (
        <TaskPanel key={selectedTask.id} task={selectedTask} milestones={msOptions} projects={projects} prefs={prefs} onClose={close} />
      )}
      {!selectedTask && selectedMs && (
        <MilestonePanel
          key={selectedMs.id}
          milestone={selectedMs}
          projectName={project.name}
          tasks={tasks.filter((t) => t.milestoneId === selectedMs.id)}
          prefs={prefs}
          onClose={close}
          onOpenTask={(id) => select(`task=${id}`)}
        />
      )}
    </div>
  );
}

type Fmt = ReturnType<typeof useFormatDate>;

const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

function relDay(iso: string, today: string, fmt: Fmt, fmtTime: (d: string) => string, tz: string) {
  const d = dayInTz(new Date(iso), tz);
  if (d === today) return `today ${fmtTime(iso)}`;
  return fmt(iso, { time: true });
}

/* First-visit flags, decided once per page load so the hint stays until the next load. */
const firstVisits = new Map<string, boolean>();
const noSubscribe = () => () => {};
function readFirstVisit(key: string): boolean {
  if (!firstVisits.has(key)) {
    let first = false;
    try {
      first = !localStorage.getItem(key);
      if (first) localStorage.setItem(key, "1");
    } catch {
      /* storage blocked: keep the hint hidden */
    }
    firstVisits.set(key, first);
  }
  return firstVisits.get(key)!;
}

/** True only on the first visit of this browser (hint text that should not stay forever). */
function useFirstVisit(key: string) {
  return useSyncExternalStore(noSubscribe, () => readFirstVisit(key), () => false);
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "bg-ground border-line h-8 cursor-pointer rounded-full border px-3 text-[12px]",
        value ? "text-text border-[#5E5D59]" : "text-muted",
      )}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
