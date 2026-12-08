"use client";
import { useCallback, useEffect, useMemo, useOptimistic, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import {
  PROJECT_STATUS_LABEL,
  STATUS_LABEL,
  dayInTz,
  fmtDay,
  fmtInstant,
  statusTimestamps,
  weekRange,
  type TaskStatus,
} from "@/server/projects/rules";
import { createMilestoneAction, createTaskAction, loadActivityAction, moveTaskAction, setActivityOpenAction } from "@/app/(app)/projects/actions";
import { ScrollArea } from "@/components/ui/layout";

type ActivityRow = { id: number; text: string; createdAt: string; actorLabel: string };
import { Board } from "./Board";
import { MilestonePanel, TaskPanel } from "./DetailPanel";
import { fmtShort } from "./format";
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
        {/* Title block + KPIs */}
        <div data-page-title className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className={cn("lbl", atRisk ? "text-accent" : "")}>
              {PROJECT_STATUS_LABEL[project.status]}
              {summary.behindDays > 0 && ` · ${summary.behindDays} ${summary.behindDays === 1 ? "day" : "days"} behind`}
              {project.archivedAt && " · Archived"}
            </span>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <h1 className="font-display m-0 min-w-0 text-[28px] leading-[1.15] font-light tracking-[-0.02em] break-words md:text-[32px]">{project.name}</h1>
              {titleActions && <div className="flex shrink-0 items-center gap-2">{titleActions}</div>}
            </div>
            {project.description && <span className="text-muted">{project.description}</span>}
          </div>
          <div className="grid w-full grid-cols-2 gap-2.5 sm:w-auto sm:grid-cols-[repeat(4,minmax(110px,1fr))]">
            <Kpi label="Progress" value={kpis.progress == null ? "—" : `${kpis.progress}%`} />
            <Kpi label="Open" value={String(tasks.filter((t) => t.status !== "done").length)} />
            <Kpi label="Behind" value={kpis.behindDays ? `${kpis.behindDays} d` : "0 d"} accent={kpis.behindDays > 0} />
            <Kpi label="Due" value={kpis.due ? fmtDay(kpis.due, prefs.dateFormat) : "—"} small />
          </div>
        </div>

        {/* Milestones */}
        <section aria-label="Milestones" className="bg-card border-border flex flex-col gap-3 rounded-[24px] border px-6 py-[22px]">
          <div className="flex items-center justify-between">
            <span className="lbl text-text">Milestones</span>
            {newMs == null ? (
              <button onClick={() => setNewMs("")} className="bg-chip text-text cursor-pointer rounded-full px-3 py-1.5 text-[13px] hover:bg-[#2A2A28]">
                + Milestone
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
            <div className="border-line grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-1.5 border-t pt-3.5">
              {data.milestones.map((m) => {
                const sel = selectedMilestoneId === m.id;
                const late = m.state === "late";
                const isDone = m.state === "done";
                const planned = m.state === "planned";
                const stateText = isDone
                  ? `done ${m.completedAt ? fmtShort(dayInTz(new Date(m.completedAt), prefs.tz), prefs.dateFormat) : ""}`
                  : late
                    ? `late · ${m.lateDays} d`
                    : m.state === "in_progress"
                      ? `in progress · ${m.tasksDone}/${m.tasksTotal}`
                      : "planned";
                return (
                  <button
                    key={m.id}
                    onClick={() => select(`ms=${m.id}`)}
                    aria-label={`Edit milestone ${m.name}`}
                    aria-current={sel || undefined}
                    className={cn("flex cursor-pointer flex-col gap-1 rounded-xl px-2 py-1.5 text-left hover:bg-[#1C1C1B]", sel && "bg-chip")}
                  >
                    <span
                      className="box-border h-3 w-3 rounded-full border-[1.5px]"
                      style={{
                        background: isDone ? "#EDEBE6" : late ? "#F08A6E" : m.state === "in_progress" ? "#9B9890" : "#161615",
                        borderColor: planned ? "#6E6D68" : late ? "#F08A6E" : m.state === "in_progress" ? "#9B9890" : "#EDEBE6",
                      }}
                    />
                    <span className={cn("text-[13px]", planned ? "text-muted" : late ? "text-accent" : "text-text")}>{m.name}</span>
                    <span className="text-muted font-mono text-[10px]">
                      {m.startDate || m.targetDate
                        ? `${fmtShort(m.startDate, prefs.dateFormat) || "…"} → ${fmtShort(m.targetDate, prefs.dateFormat) || "…"}`
                        : "no dates"}
                    </span>
                    <span className={cn("font-mono text-[10px]", late ? "text-accent" : "text-faint")}>{stateText}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Board */}
        <section aria-label="Board" className="bg-card border-border flex flex-col gap-3 rounded-[24px] border px-6 pt-[22px] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="lbl text-text">Board</span>
            <span className="text-muted hidden font-mono text-[11px] lg:inline">Drag cards between columns · click to open</span>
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
                "cursor-pointer rounded-full border px-3 py-1.5 font-mono text-[11px] transition-colors",
                filters.claude ? "bg-text text-ground border-text" : "border-line text-muted hover:text-text",
              )}
            >
              ✦ Created by Claude
            </button>
            {(filters.milestone || filters.priority || filters.due || filters.claude) && (
              <button onClick={() => setFilters({ milestone: "", priority: "", due: "", claude: false })} className="text-muted hover:text-text cursor-pointer text-[12px] underline">
                Clear
              </button>
            )}
          </div>
          <Board tasks={tasks} visible={visible} selectedId={selectedId} tz={prefs.tz} now={now} onOpen={(id) => select(`task=${id}`)} onMove={move} onAdd={add} />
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
              <span className="lbl text-text">Activity</span>
              <span className="text-muted font-mono text-[11px]">
                {data.activityCount} {data.activityCount === 1 ? "entry" : "entries"}
                {lastAct && ` · last: ${relDay(lastAct.createdAt, prefs, today)}`}
              </span>
            </span>
            <span className="text-muted font-mono text-[12px]">{activityOpen ? "Hide ▴" : "Show ▾"}</span>
          </button>
          {activityOpen && (
            <div id="project-activity">
              <ScrollArea maxHeight={220} label="Activity entries">
                {activityRows.map((a) => (
                  <div key={a.id} className="flex gap-4 border-t border-[#1E1E1C] py-2.5">
                    <span className="text-muted w-[110px] shrink-0 font-mono text-[11px]">{relDay(a.createdAt, prefs, today)}</span>
                    <span className="flex-1 text-[13px]">{a.text}</span>
                    <span className="lbl shrink-0">{a.actorLabel}</span>
                  </div>
                ))}
                {data.activityCount > activityRows.length && (
                  <button
                    type="button"
                    onClick={loadMoreActivity}
                    disabled={loadingMore}
                    className="text-muted hover:text-text block w-full cursor-pointer border-t border-[#1E1E1C] py-2.5 text-left font-mono text-[11px]"
                  >
                    {loadingMore ? "Loading…" : `Load more · ${data.activityCount - activityRows.length} older`}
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

function relDay(iso: string, prefs: Prefs, today: string) {
  const at = new Date(iso);
  const d = dayInTz(at, prefs.tz);
  const time = fmtInstant(at, prefs.tz, prefs.dateFormat).split(" ")[1];
  if (d === today) return `today ${time}`;
  return `${fmtShort(d, prefs.dateFormat)} ${time}`;
}

function Kpi({ label, value, accent, small }: { label: string; value: string; accent?: boolean; small?: boolean }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 rounded-[18px] border px-4 py-3.5",
        accent ? "border-[rgba(229,96,63,.28)] bg-[rgba(229,96,63,.08)]" : "bg-card border-border",
      )}
    >
      <span className="lbl">{label}</span>
      <span className={cn("big", small ? "text-[22px] leading-9" : "text-[36px]", accent && "text-accent")}>{value}</span>
    </div>
  );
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
        "bg-ground border-line cursor-pointer rounded-full border px-3 py-1.5 font-mono text-[11px] outline-none",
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
