"use client";
// Agent runs inline on a task or project (VITA-154, Link 3): a composer to start work, then the runs
// with status, agent, output and stop. No separate logs page. Polls only while a run is active and
// the tab is visible.
//
// Task panel: assigning an agent (Agent row above) starts a run with the ticket content (dispatch v2);
// no instructions box, only "Run again" while nothing is running.
// Project panel: pick who runs it (team first, default agent otherwise); a task is created for it.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Square } from "lucide-react";
import { Chip, PillButton, Skeleton } from "@/components/ui/primitives";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { cn } from "@/lib/cn";
import { dispatchAgentAction, stopAgentAction } from "@/server/agents/actions";
import type { RunView } from "@/server/agents/service";
import { AgentMark } from "./AgentMark";
import { AgentPicker } from "./AgentPicker";
import { loadTeam } from "./useTeam";
import { useRunsChanged } from "./runsChanged";

const ACTIVE = new Set(["queued", "running", "stopping", "waiting", "unknown"]);

export const STATUS: Record<string, { label: string; tone: "ok" | "accent" | "muted" | "neutral" }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "ok" },
  stopping: { label: "Stopping", tone: "neutral" },
  waiting: { label: "Waiting for approval", tone: "accent" },
  completed: { label: "Completed", tone: "ok" },
  failed: { label: "Failed", tone: "accent" },
  cancelled: { label: "Cancelled", tone: "muted" },
  interrupted: { label: "Interrupted", tone: "accent" },
  unknown: { label: "Needs attention", tone: "accent" },
};

type RunsState = { enabled: boolean; runs: RunView[] };

async function fetchRuns(q: { projectId?: number; taskId?: number; refresh: boolean }): Promise<RunsState> {
  const p = new URLSearchParams();
  if (q.taskId) p.set("taskId", String(q.taskId));
  else if (q.projectId) p.set("projectId", String(q.projectId));
  if (q.refresh) p.set("refresh", "1");
  const res = await fetch(`/api/agents/runs?${p}`, { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Couldn't load agent runs (HTTP ${res.status}).`);
  return body as RunsState;
}

const box =
  "bg-card border border-border rounded-inner text-text px-3 py-2 text-[13px] w-full hover:border-border-strong transition-colors duration-150";

function when(iso: string) {
  const d = new Date(iso);
  const same = d.toDateString() === new Date().toDateString();
  return same
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function AgentRuns({
  projectId,
  taskId,
  assignee,
  showTask,
  hideWhenEmpty,
  frame = (b) => b,
  runsHeading,
}: {
  projectId: number;
  /** Task panel: only this task's runs; Start runs the task's assignee on it. */
  taskId?: number;
  /** Task panel: the task's agent assignee (null = none yet). */
  assignee?: string | null;
  /** Project panel: show which task each run belongs to. */
  showTask?: boolean;
  /** Task panel: render nothing while Hermes is off and the task has no runs. */
  hideWhenEmpty?: boolean;
  /** Wraps the content (e.g. with a section heading); not called when nothing is rendered. */
  frame?: (body: React.ReactNode) => React.ReactNode;
  /** Project panel: heading above the run list. */
  runsHeading?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<RunsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    (refresh: boolean) =>
      fetchRuns({ projectId, taskId, refresh }).then(
        (d) => (setState(d), setError(null)),
        (e: Error) => setError(e.message),
      ),
    [projectId, taskId],
  );

  useRunsChanged(taskId, useCallback(() => void load(false), [load]));
  useEffect(() => {
    let alive = true;
    fetchRuns({ projectId, taskId, refresh: true }).then(
      (d) => alive && setState(d),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [projectId, taskId]);

  const anyActive = !!state?.runs.some((r) => ACTIVE.has(r.status));
  // The last active run ended: refresh the header count and the roster's run counts.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !anyActive) {
      void loadTeam(projectId, true);
      router.refresh();
    }
    wasActive.current = anyActive;
  }, [anyActive, projectId, router]);
  useEffect(() => {
    if (!anyActive) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 10_000);
    return () => clearInterval(id);
  }, [anyActive, load]);

  if (!state) {
    if (error)
      return hideWhenEmpty
        ? null
        : frame(
            <div role="alert" className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-bad">{error}</span>
              <button type="button" onClick={() => void load(true)} className="text-text cursor-pointer underline-offset-2 hover:underline">
                Try again
              </button>
            </div>,
          );
    return hideWhenEmpty ? null : frame(<Skeleton className="h-24" />);
  }
  if (hideWhenEmpty && !state.enabled && state.runs.length === 0) return null;

  const onStarted = (run: RunView) => {
    setState((s) => (s ? { ...s, runs: [run, ...s.runs.filter((x) => x.id !== run.id)] } : s));
    void loadTeam(projectId, true); // active run counts on the roster
    router.refresh(); // the Agents button count; a new task on the board (project panel)
  };

  return frame(
    <div className="flex flex-col gap-4">
      {state.enabled ? (
        taskId ? (
          <TaskStart projectId={projectId} taskId={taskId} assignee={assignee ?? null} active={anyActive} onDone={onStarted} />
        ) : (
          <ProjectComposer projectId={projectId} onDone={onStarted} />
        )
      ) : (
        <p className="text-muted m-0 text-[13px]">
          Hermes is off.{" "}
          <SettingsLink to="hermes" className="text-text underline-offset-2 hover:underline">
            Set it up in Settings › Hermes agents
          </SettingsLink>{" "}
          to start agents.
        </p>
      )}
      <div className="flex flex-col gap-2">
        {runsHeading && (
          <h3 className="text-muted m-0 text-[13px] font-medium">
            {runsHeading}
            {state.runs.length > 0 && <span className="num text-faint font-mono"> {state.runs.length}</span>}
          </h3>
        )}
        {state.runs.length === 0 ? (
          <p className="text-muted m-0 text-[13px]">{taskId ? "No runs on this task yet." : "No agent runs in this project yet."}</p>
        ) : (
          <ol className="m-0 flex max-h-[480px] list-none flex-col overflow-y-auto overscroll-contain p-0" aria-live="polite">
            {state.runs.map((r) => (
              <RunItem
                key={r.id}
                run={r}
                showTask={showTask}
                onChange={(run) => setState((s) => (s ? { ...s, runs: s.runs.map((x) => (x.id === run.id ? { ...run, taskTitle: x.taskTitle } : x)) } : s))}
              />
            ))}
          </ol>
        )}
      </div>
    </div>,
  );
}

function RunItem({ run, showTask, onChange }: { run: RunView; showTask?: boolean; onChange: (r: RunView) => void }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const st = STATUS[run.status] ?? { label: run.status, tone: "neutral" as const };
  const active = ACTIVE.has(run.status);

  async function stop() {
    setBusy(true);
    const r = await stopAgentAction(run.id);
    setBusy(false);
    setConfirming(false);
    if (!r.ok) return setNote(r.error);
    setNote(r.data.message);
    onChange(r.data.run);
  }

  return (
    <li className="border-line flex flex-col gap-2 border-t py-3 first:border-t-0 first:pt-0" data-agent-run={run.id}>
      <div className="flex min-w-0 items-center gap-2">
        <AgentMark name={run.profile} size={20} />
        <span translate="no" className="text-text truncate text-[13px] font-medium" title="Agent (Hermes profile)">
          {run.profile}
        </span>
        <Chip tone={st.tone} dot className="py-0.5">
          {st.label}
        </Chip>
        <span className="text-blue num ml-auto shrink-0 font-mono text-[12px]" title={new Date(run.createdAt).toLocaleString()}>
          #{run.id}, {when(run.createdAt)}
        </span>
      </div>
      {showTask && run.taskTitle && run.taskId && (
        <a
          href={`/projects/${run.projectId}?task=${run.taskId}`}
          className="text-text rounded-chip text-[13px] break-words underline-offset-2 hover:underline"
        >
          {run.taskTitle}
        </a>
      )}
      {!(showTask && run.work.trim() === run.taskTitle?.trim()) && (
        <p className="text-muted m-0 line-clamp-2 text-[13px] break-words">{run.work}</p>
      )}
      {run.skill && <span className="text-faint text-[12px]">Skill: {run.skill}</span>}
      {run.error && (
        <p className={cn("m-0 text-[12px] break-words", run.status === "queued" ? "text-muted" : "text-bad")}>{run.error}</p>
      )}
      {run.draining && !run.error && <p className="text-accent-text m-0 text-[12px]">Hermes is shutting down; this run will likely end interrupted.</p>}
      {run.output && (
        <details className="group" open={!active && run.status === "completed"}>
          <summary className="text-muted hover:text-text rounded-chip inline-flex cursor-pointer list-none items-center gap-1 text-[12px] [&::-webkit-details-marker]:hidden">
            <ChevronDown size={13} aria-hidden className="-rotate-90 transition-transform duration-150 group-open:rotate-0 motion-reduce:transition-none" />
            Output
          </summary>
          <div className={cn(box, "mt-1.5 max-h-[240px] overflow-y-auto overscroll-contain font-mono text-[12px] break-words whitespace-pre-wrap")}>{run.output}</div>
        </details>
      )}
      {(active || note || run.usage?.totalTokens) && (
        <div className="flex flex-wrap items-center gap-2">
          {active && run.status !== "stopping" && !confirming && (
            <PillButton type="button" size="sm" variant="ghost" onClick={() => setConfirming(true)} className="-ml-3">
              <Square size={12} aria-hidden />
              Stop
            </PillButton>
          )}
          {confirming && (
            <span
              className="flex items-center gap-1"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setConfirming(false);
                }
              }}
            >
              <span className="text-muted text-[12px]">Stop this run?</span>
              <PillButton type="button" size="sm" variant="danger" autoFocus disabled={busy} onClick={() => void stop()}>
                {busy ? "Stopping…" : "Stop run"}
              </PillButton>
              <PillButton type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Keep running
              </PillButton>
            </span>
          )}
          {run.usage?.totalTokens ? <span className="text-blue text-[12px]"><span className="num font-mono">{run.usage.totalTokens.toLocaleString()}</span> tokens</span> : null}
          {note && <span className="text-muted text-[12px]">{note}</span>}
        </div>
      )}
    </li>
  );
}

/** Shared: instructions field + Start button. Cmd/Ctrl+Enter starts. */
function Composer({
  id,
  label,
  placeholder,
  agentLine,
  startLabel,
  canStart,
  needsText,
  onStart,
}: {
  id: string;
  label: string;
  placeholder: string;
  agentLine: React.ReactNode;
  startLabel: string;
  canStart: boolean;
  /** Empty instructions not allowed (project composer: the text becomes the task). */
  needsText: boolean;
  onStart: (work: string) => Promise<{ ok: boolean; text: string }>;
}) {
  const [work, setWork] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const hintId = `${id}-hint`;

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy || !canStart || (needsText && !work.trim())) return;
    setBusy(true);
    setMsg(null);
    const r = await onStart(work);
    setBusy(false);
    setMsg(r);
    if (r.ok) setWork("");
  }

  return (
    <form onSubmit={submit} className="border-border bg-inner rounded-inner flex flex-col gap-2 border p-3">
      {agentLine}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <textarea
        id={id}
        name="instructions"
        rows={3}
        autoComplete="off"
        className={cn(box, "resize-y leading-[1.5]")}
        placeholder={placeholder}
        value={work}
        aria-describedby={hintId}
        onChange={(e) => setWork(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span id={hintId} className="text-faint text-[12px]">
          {needsText ? "A task is created for the run." : "The task’s title and description are sent along."}
        </span>
        <PillButton type="submit" size="sm" variant="outline" className="ml-auto" disabled={busy || !canStart || (needsText && !work.trim())}>
          {busy ? "Starting…" : startLabel}
        </PillButton>
      </div>
      <p aria-live="polite" className={cn("m-0 text-[12px] empty:hidden", msg?.ok ? "text-muted" : "text-bad")}>
        {msg?.text}
      </p>
    </form>
  );
}

/** Task panel: assigning an agent starts it on the ticket, so there is no instructions box. Only a re-run when idle. */
function TaskStart({
  projectId,
  taskId,
  assignee,
  active,
  onDone,
}: {
  projectId: number;
  taskId: number;
  assignee: string | null;
  active: boolean;
  onDone: (r: RunView) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!assignee)
    return (
      <p className="border-border text-muted rounded-inner m-0 border border-dashed px-3 py-3 text-[13px] leading-[1.5]">
        Assign an agent in the <span className="text-text">Agent</span> row above. It starts working on this ticket right away, using the title,
        description and checklist.
      </p>
    );
  async function rerun() {
    setBusy(true);
    setMsg(null);
    const r = await dispatchAgentAction({ projectId, taskId, work: null });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    onDone(r.data.run);
    setMsg({ ok: true, text: r.data.message });
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <AgentMark name={assignee} size={18} />
        <span className="text-muted">
          <span translate="no" className="text-text font-medium">
            {assignee}
          </span>{" "}
          {active ? "is working on this ticket." : "works from the ticket content."}
        </span>
        {!active && (
          <PillButton type="button" size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => void rerun()}>
            {busy ? "Starting…" : "Run again"}
          </PillButton>
        )}
      </div>
      <p aria-live="polite" className={cn("m-0 text-[12px] empty:hidden", msg?.ok ? "text-muted" : "text-bad")}>
        {msg?.text}
      </p>
    </div>
  );
}

function ProjectComposer({ projectId, onDone }: { projectId: number; onDone: (r: RunView) => void }) {
  const [agent, setAgent] = useState<string | null>(null);
  const id = `compose-p${projectId}`;
  const name = agent ?? "default";
  return (
    <Composer
      id={id}
      label="What should the agent do?"
      placeholder="What should the agent do? For example: research three competitors…"
      agentLine={
        <span className="flex items-center gap-2 text-[12px]">
          <span className="text-muted">Runs as</span>
          <AgentPicker
            projectId={projectId}
            mode="run"
            value={agent}
            onPick={setAgent}
            label="Agent that runs it"
            triggerClassName="hover:bg-chip rounded-full -ml-1 inline-flex h-7 max-w-full cursor-pointer items-center gap-1.5 pr-2 pl-1 transition-colors duration-150"
            renderTrigger={() => (
              <>
                <AgentMark name={name} size={18} />
                <span translate="no" className="text-text font-medium whitespace-nowrap">{agent ?? "Default agent"}</span>
                <ChevronDown size={13} aria-hidden className="text-faint" />
              </>
            )}
          />
        </span>
      }
      startLabel="Start agent"
      canStart
      needsText
      onStart={async (work) => {
        const r = await dispatchAgentAction({ projectId, work, profile: agent ?? "default" });
        if (!r.ok) return { ok: false, text: r.error };
        onDone(r.data.run);
        return { ok: true, text: r.data.message };
      }}
    />
  );
}
