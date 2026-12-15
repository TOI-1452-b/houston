"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Bot, History, Inbox, Plus } from "lucide-react";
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
import {
  createMilestoneAction,
  createTaskAction,
  loadActivityAction,
  moveTaskAction,
} from "@/app/(app)/projects/actions";
import { PageTitle } from "@/components/ui/layout";
import { useFormatDate, useFormatTime } from "@/components/ui/date";

import { Board } from "./Board";
import { MilestonePanel, PanelShell, TaskPanel } from "./DetailPanel";
import { InboxPanel, type InboxData } from "./InboxPanel";
import { AgentRuns } from "@/components/agents/AgentRuns";
import { AgentTeam } from "@/components/agents/AgentTeam";
import type { ProjectAgentsPageData } from "@/server/agents/team";
import { isRoutine, viewNeedsYear } from "./format";
import { useToast } from "./Toast";
import type { BoardTask, Option, Prefs, ProjectDetail, TaskDetail } from "./types";

type ActivityRow = { id: number; text: string; createdAt: string; actorLabel: string };

/** `restore` puts back the timestamps a task had before (undo, PROJ-7). */
type Move = { id: number; status: TaskStatus; index: number; now: string; restore?: TaskTimes };
type TaskTimes = { startedAt: string | null; completedAt: string | null };

/** Applies a board move to the task list: renumbers the old and the new column. */
function applyMove(tasks: BoardTask[], m: Move): BoardTask[] {
  const t = tasks.find((x) => x.id === m.id);
  if (!t) return tasks;
  const ts = statusTimestamps(
    t.status,
    m.status,
    {
      startedAt: t.startedAt ? new Date(t.startedAt) : null,
      completedAt: t.completedAt ? new Date(t.completedAt) : null,
    },
    new Date(m.now),
  );
  const moved: BoardTask = {
    ...t,
    status: m.status,
    startedAt: m.restore ? m.restore.startedAt : (ts.startedAt?.toISOString() ?? null),
    completedAt: m.restore ? m.restore.completedAt : (ts.completedAt?.toISOString() ?? null),
  };
  const byPos = (a: BoardTask, b: BoardTask) => a.position - b.position || a.id - b.id;
  const target = tasks.filter((x) => x.status === m.status && x.id !== m.id).sort(byPos);
  target.splice(Math.max(0, Math.min(target.length, m.index)), 0, moved);
  const pos = new Map(target.map((x, i) => [x.id, i]));
  const old = tasks.filter((x) => x.status === t.status && x.id !== m.id).sort(byPos);
  if (t.status !== m.status) old.forEach((x, i) => pos.set(x.id, i));
  return tasks.map((x) =>
    x.id === m.id ? { ...moved, position: pos.get(x.id)! } : pos.has(x.id) ? { ...x, position: pos.get(x.id)! } : x,
  );
}

type Filters = { milestone: string; priority: string; due: string; claude: boolean };

export function ProjectView({
  data,
  selectedTask,
  selectedMilestoneId,
  projects,
  prefs,
  serverNow,
  titleActions,
  inbox,
  agents,
}: {
  data: ProjectDetail;
  selectedTask: TaskDetail | null;
  selectedMilestoneId: number | null;
  projects: Option[];
  prefs: Prefs;
  serverNow: string;
  /** Page actions for the title row (VITA-140: never in the global header). */
  titleActions?: React.ReactNode;
  /** Project inbox (inbound items + contacts); null when the mail module is off. */
  inbox?: InboxData | null;
  /** Hermes agents (VITA-154): run counts, the team and task assignees; null when there's nothing to show. */
  agents?: ProjectAgentsPageData | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [, start] = useTransition();
  const now = useMemo(() => new Date(serverNow), [serverNow]);
  const { project, summary, kpis } = data;
  const [tasks, addMove] = useOptimistic(data.tasks, applyMove);
  const params = useSearchParams();
  // Filters live in the URL (ux-rules 4.2), written with history.replaceState: instant, no server round trip.
  const filters: Filters = useMemo(
    () => ({
      milestone: params.get("milestone") ?? "",
      priority: params.get("priority") ?? "",
      due: params.get("due") ?? "",
      claude: params.get("by") === "claude",
    }),
    [params],
  );
  const urlWith = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      return next.size ? `${pathname}?${next}` : pathname;
    },
    [params, pathname],
  );
  const setFilters = (f: Filters) =>
    window.history.replaceState(
      null,
      "",
      urlWith({
        milestone: f.milestone || null,
        priority: f.priority || null,
        due: f.due || null,
        by: f.claude ? "claude" : null,
      }),
    );
  const filtered = !!(filters.milestone || filters.priority || filters.due || filters.claude);
  const activityOpen = params.get("activity") === "1";
  const inboxOpen = !!inbox && params.get("inbox") === "1" && !activityOpen;
  const agentsOpen = !!agents && params.get("agents") === "1" && !activityOpen && !inboxOpen;
  const sideOpen = activityOpen || inboxOpen || agentsOpen;
  const [newMs, setNewMs] = useState<string | null>(null);
  const addingMs = useRef(false);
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

  /** Opens a task (`task=12`) or milestone (`ms=3`) panel, or closes panels (`null`); filters stay. */
  const select = useCallback(
    (q: string | null) => {
      const [k, v] = q ? q.split("=") : [];
      router.replace(urlWith({ task: null, ms: null, activity: null, inbox: null, agents: null, ...(k ? { [k]: v } : {}) }), {
        scroll: false,
      });
    },
    [router, urlWith],
  );
  const close = useCallback(() => {
    if (sideOpen && !selectedTask && !selectedMilestoneId)
      window.history.replaceState(null, "", urlWith({ activity: null, inbox: null, agents: null }));
    else select(null);
  }, [sideOpen, selectedTask, selectedMilestoneId, select, urlWith]);
  const toggleActivity = () => {
    if (activityOpen) return window.history.replaceState(null, "", urlWith({ activity: null }));
    // The activity rows are already on the page: no server round trip unless a panel has to close.
    if (selectedTask || selectedMilestoneId) select("activity=1");
    else window.history.replaceState(null, "", urlWith({ activity: "1", inbox: null, agents: null }));
  };
  const toggleInbox = () => {
    if (inboxOpen) return window.history.replaceState(null, "", urlWith({ inbox: null }));
    if (selectedTask || selectedMilestoneId) select("inbox=1");
    else window.history.replaceState(null, "", urlWith({ inbox: "1", activity: null, agents: null }));
  };
  const toggleAgents = () => {
    if (agentsOpen) return window.history.replaceState(null, "", urlWith({ agents: null }));
    if (selectedTask || selectedMilestoneId) select("agents=1");
    else window.history.replaceState(null, "", urlWith({ agents: "1", activity: null, inbox: null }));
  };
  const selectedId = selectedTask?.id ?? null;

  // Changes from Claude (MCP) or another tab: refresh when the tab comes back and every 30 s while it is visible,
  // but never in the middle of a drag, an open editor or a dialog (PROJ-8).
  useEffect(() => {
    const busy = () => {
      const a = document.activeElement;
      return (
        !!document.querySelector("[data-board-dragging], dialog[open]") ||
        (a instanceof HTMLElement && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)))
      );
    };
    const refresh = () => {
      if (document.visibilityState === "visible" && !busy()) router.refresh();
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [router]);

  // Esc closes the panel (dialogs and drags stop the event first).
  useEffect(() => {
    if (!selectedTask && !selectedMilestoneId && !sideOpen) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      close();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [selectedTask, selectedMilestoneId, sideOpen, close]);

  const today = dayInTz(now, prefs.tz);
  const [wStart, wEnd] = weekRange(today);
  const visible = useCallback(
    (t: BoardTask) => {
      if (
        filters.milestone === "none"
          ? t.milestoneId != null
          : filters.milestone && String(t.milestoneId) !== filters.milestone
      )
        return false;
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
    const full = tasks
      .filter((t) => t.status === status && t.id !== id)
      .sort((a, b) => a.position - b.position || a.id - b.id);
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
                const restore = { startedAt: t.startedAt, completedAt: t.completedAt };
                addMove({ id, status: t.status, index: fromPos, now: new Date().toISOString(), restore });
                const undo = await moveTaskAction(id, t.status, fromPos, restore);
                if (!undo.ok) toast({ text: undo.error, tone: "error" });
              }),
          },
        });
    });
  };

  /** Inline add: takes the milestone and priority filters over, so the new card shows up where it was typed. */
  const add = async (status: TaskStatus, title: string) => {
    const res = await createTaskAction({
      title,
      status,
      projectId: project.id,
      milestoneId: filters.milestone && filters.milestone !== "none" ? Number(filters.milestone) : null,
      ...(filters.priority ? { priority: filters.priority as BoardTask["priority"] } : {}),
    });
    if (!res.ok) toast({ text: res.error, tone: "error" });
    else if (filters.due || filters.claude)
      toast({
        text: "Task added, hidden by the current filters",
        action: { label: "Clear filters", onClick: clearFilters },
      });
    return res.ok;
  };
  const clearFilters = () => setFilters({ milestone: "", priority: "", due: "", claude: false });

  const addMilestone = async (name: string) => {
    if (addingMs.current) return;
    addingMs.current = true;
    const res = await createMilestoneAction(project.id, { name });
    addingMs.current = false;
    if (!res.ok) return toast({ text: res.error, tone: "error" });
    setNewMs(null);
    select(`ms=${(res.data as { id: number }).id}`);
  };

  const noMatch = filtered && tasks.length > 0 && !tasks.some(visible);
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
      {/* Desktop: title, milestones and board fit the screen; the columns scroll inside. Short
          screens and phones fall back to scrolling this pane. */}
      <div data-scroll-root className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto pb-16 md:pb-0">
        <PageTitle
          title={project.name}
          actions={
            <>
              <button
                type="button"
                onClick={toggleActivity}
                aria-pressed={activityOpen}
                aria-label="Activity"
                title={
                  lastAct ? `Last change ${relDay(lastAct.createdAt, today, fmt, fmtTime, prefs.tz)}` : "No changes yet"
                }
                className={cn(
                  "focus-visible:outline-accent inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-2 rounded-full px-3 text-[13px] sm:px-4 font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2",
                  activityOpen ? "bg-chip text-text" : "text-muted hover:text-text hover:bg-chip",
                )}
              >
                <History size={15} aria-hidden />
                <span className="hidden sm:inline">Activity</span>
              </button>
              {inbox && (
                <button
                  type="button"
                  onClick={toggleInbox}
                  aria-pressed={inboxOpen}
                  aria-label={inbox.unread ? `Inbox, ${inbox.unread} unread` : "Inbox"}
                  title={inbox.unread ? `${inbox.unread} new from outside` : "Mail from this project's contacts"}
                  className={cn(
                    "focus-visible:outline-accent relative inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-2 rounded-full px-3 text-[13px] sm:px-4 font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2",
                    inboxOpen ? "bg-chip text-text" : "text-muted hover:text-text hover:bg-chip",
                  )}
                >
                  <Inbox size={15} aria-hidden />
                  <span className="hidden sm:inline">Inbox</span>
                  {inbox.unread > 0 && (
                    <>
                      <span className="bg-accent text-ground num hidden min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold sm:inline-block">
                        {inbox.unread > 99 ? "99+" : inbox.unread}
                      </span>
                      <span aria-hidden className="bg-accent absolute top-2 right-2 size-2 rounded-full sm:hidden" />
                    </>
                  )}
                </button>
              )}
              {agents && (
                <button
                  type="button"
                  onClick={toggleAgents}
                  aria-pressed={agentsOpen}
                  aria-label={agents.active ? `Agents, ${agents.active} running` : "Agents"}
                  title={agents.active ? `${agents.active} agent ${agents.active === 1 ? "run" : "runs"} active` : "Agent team and runs"}
                  className={cn(
                    "focus-visible:outline-accent relative inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-2 rounded-full px-3 text-[13px] sm:px-4 font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2",
                    agentsOpen ? "bg-chip text-text" : "text-muted hover:text-text hover:bg-chip",
                  )}
                >
                  <Bot size={15} aria-hidden />
                  <span className="hidden sm:inline">Agents</span>
                  {agents.active > 0 && (
                    <span className="bg-chip text-text num hidden min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold sm:inline-block">
                      {agents.active}
                    </span>
                  )}
                </button>
              )}
              {titleActions}
            </>
          }
          summary={
            <>
              <span className={cn(atRisk && "text-accent")}>
                {PROJECT_STATUS_LABEL[project.status]}
                {summary.behindDays > 0 &&
                  `, ${summary.behindDays} ${summary.behindDays === 1 ? "day" : "days"} behind`}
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

        {/* Milestones: one row, scrolls sideways when there are more than fit. */}
        <section
          aria-label="Milestones"
          className="bg-card border-border flex shrink-0 flex-col gap-2 rounded-[24px] border px-6 pt-4 pb-3"
        >
          <div className="flex min-h-8 items-center justify-between gap-3">
            <h2 className="tile-title m-0">Milestones</h2>
            {newMs == null ? (
              <button
                type="button"
                onClick={() => setNewMs("")}
                className="text-muted hover:text-text hover:bg-chip focus-visible:outline-accent -mr-2.5 flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] transition-colors focus-visible:outline-2"
              >
                <Plus size={14} aria-hidden />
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
                className="bg-ground border-line text-text focus:border-border-strong h-8 w-[min(240px,60vw)] rounded-xl border px-3 text-[13px] outline-none"
              />
            )}
          </div>
          {data.milestones.length === 0 ? (
            <p className="text-muted m-0 pb-1.5 text-[13px]">
              No milestones yet. Add one to group tasks and track progress.
            </p>
          ) : (
            <div className="-mx-2 flex snap-x gap-1 overflow-x-auto overscroll-x-contain pb-1">
              {data.milestones.map((m) => {
                const sel = selectedMilestoneId === m.id;
                const late = m.state === "late";
                const isDone = m.state === "done";
                const planned = m.state === "planned";
                const range =
                  m.startDate && m.targetDate
                    ? `${fmt(m.startDate)} – ${fmt(m.targetDate)}`
                    : m.targetDate
                      ? `Due ${fmt(m.targetDate)}`
                      : m.startDate
                        ? `From ${fmt(m.startDate)}`
                        : "No dates";
                // One short second line: what matters now (late, progress, done), else the dates.
                const line = isDone
                  ? m.completedAt
                    ? `Done ${fmt(m.completedAt)}`
                    : "Done"
                  : late
                    ? `${m.lateDays} ${m.lateDays === 1 ? "day" : "days"} late`
                    : m.state === "in_progress" && m.tasksTotal > 0
                      ? `${m.tasksDone} of ${m.tasksTotal} tasks done`
                      : range;
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-ms-id={m.id}
                    onClick={() => select(`ms=${m.id}`)}
                    title={`${m.name}\n${MILESTONE_STATE_LABEL[m.state]}, ${range}`}
                    aria-label={`Edit milestone ${m.name}, ${MILESTONE_STATE_LABEL[m.state].toLowerCase()}, ${line === range ? range : `${line}, ${range}`}`}
                    aria-current={sel || undefined}
                    className={cn(
                      "focus-visible:outline-accent flex w-[188px] shrink-0 cursor-pointer snap-start flex-col gap-0.5 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 focus-visible:outline-2",
                      sel ? "bg-chip" : "hover:bg-card-hover",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden
                        className="box-border h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px]"
                        style={{
                          background: isDone
                            ? "#EDEBE6"
                            : late
                              ? "#F08A6E"
                              : m.state === "in_progress"
                                ? "#9B9890"
                                : "transparent",
                          borderColor: planned
                            ? "#6E6D68"
                            : late
                              ? "#F08A6E"
                              : m.state === "in_progress"
                                ? "#9B9890"
                                : "#EDEBE6",
                        }}
                      />
                      <span
                        className={cn(
                          "truncate text-[13px]",
                          planned ? "text-text-soft" : late ? "text-accent" : "text-text",
                        )}
                      >
                        {m.name}
                      </span>
                    </span>
                    <span className={cn("num truncate pl-[18px] text-[12px]", late ? "text-accent" : "text-muted")}>
                      {line}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Board */}
        <section
          aria-label="Board"
          // As tall as its cards; shrinks to the screen (columns scroll inside) only when they don't fit (PROJ-3).
          className="bg-card border-border flex flex-col gap-3 rounded-[24px] border px-4 pt-4 pb-4 sm:px-6 md:min-h-0"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="tile-title m-0 mr-2">Board</h2>
            {tasks.length > 0 && (
              <>
                <FilterSelect
                  label="Milestone"
                  value={filters.milestone}
                  onChange={(v) => setFilters({ ...filters, milestone: v })}
                  options={[
                    { value: "", label: "All milestones" },
                    ...data.milestones.map((m) => ({ value: String(m.id), label: m.name })),
                    { value: "none", label: "No milestone" },
                  ]}
                />
                <FilterSelect
                  label="Priority"
                  value={filters.priority}
                  onChange={(v) => setFilters({ ...filters, priority: v })}
                  options={[
                    { value: "", label: "Any priority" },
                    { value: "high", label: "High priority" },
                    { value: "medium", label: "Medium priority" },
                    { value: "low", label: "Low priority" },
                  ]}
                />
                <FilterSelect
                  label="Due"
                  value={filters.due}
                  onChange={(v) => setFilters({ ...filters, due: v })}
                  options={[
                    { value: "", label: "Any due date" },
                    { value: "overdue", label: "Overdue" },
                    { value: "week", label: "Due this week" },
                  ]}
                />
                <button
                  type="button"
                  aria-pressed={filters.claude}
                  onClick={() => setFilters({ ...filters, claude: !filters.claude })}
                  className={cn(
                    "focus-visible:outline-accent h-8 cursor-pointer rounded-full border px-3 text-[12px] transition-colors duration-150 focus-visible:outline-2",
                    filters.claude ? "bg-text text-ground border-text" : "border-line text-muted hover:text-text",
                  )}
                >
                  Created by Claude
                </button>
                {filtered && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-muted hover:text-text h-8 cursor-pointer px-1 text-[12px] underline-offset-4 hover:underline"
                  >
                    Clear filters
                  </button>
                )}
              </>
            )}
            {(showHint || tasks.length === 0 || noMatch) && (
              <span className="text-muted ml-auto text-[12px]">
                {tasks.length === 0
                  ? "No tasks yet. Use Add task in a column to start."
                  : noMatch
                    ? "No tasks match these filters."
                    : "Drag cards between columns, click one to open it."}
              </span>
            )}
          </div>
          <Board
            yearAlways={yearAlways}
            tasks={tasks}
            visible={visible}
            selectedId={selectedId}
            tz={prefs.tz}
            now={now}
            agentAssignees={agents?.assignees}
            onOpen={(id) => select(`task=${id}`)}
            onMove={move}
            onAdd={add}
          />
        </section>
      </div>

      {selectedTask && (
        <TaskPanel
          key={selectedTask.id}
          task={selectedTask}
          milestones={msOptions}
          projects={projects}
          prefs={prefs}
          onClose={close}
          agents={agents ? { enabled: agents.enabled, assignee: agents.assignees[selectedTask.id] ?? null } : null}
        />
      )}
      {!selectedTask && selectedMs && (
        <MilestonePanel
          key={selectedMs.id}
          milestone={selectedMs}
          projectName={project.name}
          tasks={tasks.filter((t) => t.milestoneId === selectedMs.id)}
          otherTasks={tasks.filter((t) => t.milestoneId !== selectedMs.id)}
          prefs={prefs}
          onClose={close}
          onOpenTask={(id) => select(`task=${id}`)}
        />
      )}
      {!selectedTask && !selectedMs && inboxOpen && inbox && (
        <InboxPanel
          projectId={project.id}
          data={inbox}
          onClose={close}
          fmtWhen={(iso) => cap(relDay(iso, today, fmt, fmtTime, prefs.tz))}
        />
      )}
      {!selectedTask && !selectedMs && agentsOpen && (
        <PanelShell kind="Agents" code={String(agents?.team.length ?? 0)} onClose={close}>
          <AgentTeam projectId={project.id} headingId={`project-${project.id}-team`} />
          <AgentRuns projectId={project.id} showTask runsHeading="Runs" />
        </PanelShell>
      )}
      {!selectedTask && !selectedMs && activityOpen && (
        <PanelShell kind="Activity" code={String(data.activityCount)} onClose={close}>
          {activityRows.length === 0 ? (
            <p className="text-muted m-0 text-[13px]">No changes yet. Edits to tasks and milestones show up here.</p>
          ) : (
            <ol className="m-0 -mt-2 flex list-none flex-col p-0">
              {activityRows.map((a) => (
                <li key={a.id} className="border-line flex flex-col gap-0.5 border-t py-2.5 first:border-t-0">
                  <span className="text-[13px] break-words">{a.text}</span>
                  <span className="text-muted text-[12px]">
                    <span className="num">{cap(relDay(a.createdAt, today, fmt, fmtTime, prefs.tz))}</span>,{" "}
                    {a.actorLabel}
                  </span>
                </li>
              ))}
              {data.activityCount > activityRows.length && (
                <li className="border-line border-t pt-2.5">
                  <button
                    type="button"
                    onClick={loadMoreActivity}
                    disabled={loadingMore}
                    className="text-muted hover:text-text hover:bg-chip focus-visible:outline-accent -mx-2 h-8 cursor-pointer rounded-lg px-2 text-[13px] focus-visible:outline-2"
                  >
                    {loadingMore ? "Loading…" : `Show ${data.activityCount - activityRows.length} older entries`}
                  </button>
                </li>
              )}
            </ol>
          )}
        </PanelShell>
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
  return useSyncExternalStore(
    noSubscribe,
    () => readFirstVisit(key),
    () => false,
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
