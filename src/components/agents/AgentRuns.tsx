"use client";
// Agent runs inline on a task or project (VITA-154, Link 3): status, assigned profile, output,
// stop, and a small form to dispatch a new run. No separate logs page. Polls only while a run
// is active and the tab is visible.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, Square } from "lucide-react";
import { Chip, PillButton } from "@/components/ui/primitives";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { cn } from "@/lib/cn";
import { dispatchAgentAction, listAgentsAction, stopAgentAction } from "@/server/agents/actions";
import type { RunView } from "@/server/agents/service";

const ACTIVE = new Set(["queued", "running", "stopping", "waiting", "unknown"]);

const STATUS: Record<string, { label: string; tone: "ok" | "accent" | "muted" | "neutral" }> = {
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
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as RunsState;
}

const box =
  "bg-ground border border-line rounded-xl text-text px-3 py-2 text-[13px] w-full outline-none focus:border-border-strong focus-visible:border-accent";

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
  showTask,
  hideWhenEmpty,
  frame = (b) => b,
}: {
  projectId: number;
  /** Task panel: only this task's runs; dispatch attaches to it. */
  taskId?: number;
  /** Project panel: show which task each run belongs to. */
  showTask?: boolean;
  /** Task panel: render nothing while Hermes is off and the task has no runs. */
  hideWhenEmpty?: boolean;
  /** Wraps the content (e.g. with a section heading); not called when nothing is rendered. */
  frame?: (body: React.ReactNode) => React.ReactNode;
}) {
  const router = useRouter();
  const [state, setState] = useState<RunsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    (refresh: boolean) =>
      fetchRuns({ projectId, taskId, refresh }).then(
        (d) => setState(d),
        (e: Error) => setError(e.message),
      ),
    [projectId, taskId],
  );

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
  useEffect(() => {
    if (!anyActive) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 10_000);
    return () => clearInterval(id);
  }, [anyActive, load]);

  if (!state) return error && !hideWhenEmpty ? <p className="text-accent m-0 text-[13px]">{error}</p> : null;
  if (hideWhenEmpty && !state.enabled && state.runs.length === 0) return null;

  return frame(
    <div className="flex flex-col gap-3">
      {state.enabled ? (
        <DispatchForm
          projectId={projectId}
          taskId={taskId}
          onDone={(run) => {
            setState((s) => (s ? { ...s, runs: [run, ...s.runs.filter((x) => x.id !== run.id)] } : s));
            if (!taskId) router.refresh(); // a new task was created on the board
          }}
        />
      ) : (
        <p className="text-muted m-0 text-[13px]">
          Hermes is off. <SettingsLink to="hermes" className="text-text underline-offset-2 hover:underline">Set it up in Settings</SettingsLink> to dispatch agents.
        </p>
      )}
      {state.runs.length === 0 ? (
        <p className="text-muted m-0 text-[13px]">No agent runs yet.</p>
      ) : (
        <ol className="m-0 flex max-h-[480px] list-none flex-col overflow-y-auto overscroll-contain p-0">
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
    </div>,
  );
}

function RunItem({ run, showTask, onChange }: { run: RunView; showTask?: boolean; onChange: (r: RunView) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const st = STATUS[run.status] ?? { label: run.status, tone: "neutral" as const };
  const active = ACTIVE.has(run.status);

  async function stop() {
    if (!confirm(`Stop run #${run.id} (${run.profile})?`)) return;
    setBusy(true);
    const r = await stopAgentAction(run.id);
    setBusy(false);
    if (!r.ok) return setNote(r.error);
    setNote(r.data.message);
    onChange(r.data.run);
  }

  return (
    <li className="border-line flex flex-col gap-1.5 border-t py-3 first:border-t-0 first:pt-0" data-agent-run={run.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={st.tone} dot>
          {st.label}
        </Chip>
        <span className="inline-flex items-center gap-1 font-mono text-[12px]" title="Hermes profile (agent)">
          <Bot size={13} aria-hidden className="text-muted" />
          {run.profile}
        </span>
        {run.skill && <span className="text-muted text-[12px]">skill {run.skill}</span>}
        <span className="text-muted num ml-auto text-[12px]">
          #{run.id} · {when(run.createdAt)}
        </span>
      </div>
      {showTask && run.taskTitle && run.taskId && (
        <a href={`/projects/${run.projectId}?task=${run.taskId}`} className="text-text text-[13px] font-medium hover:underline">
          {run.taskTitle}
        </a>
      )}
      {!(showTask && run.work.trim() === run.taskTitle?.trim()) && (
        <p className="text-muted m-0 line-clamp-2 text-[13px] break-words">{run.work}</p>
      )}
      {run.error && <p className={cn("m-0 text-[12px]", run.status === "queued" ? "text-muted" : "text-accent")}>{run.error}</p>}
      {run.draining && !run.error && <p className="text-accent m-0 text-[12px]">Hermes is shutting down; this run will likely end interrupted.</p>}
      {run.output && (
        <details className="group" open={!active && run.status === "completed"}>
          <summary className="text-muted hover:text-text cursor-pointer text-[12px]">Output</summary>
          <div className={cn(box, "mt-1.5 max-h-[240px] overflow-y-auto overscroll-contain whitespace-pre-wrap")}>{run.output}</div>
        </details>
      )}
      {(active || note || run.usage?.totalTokens) && (
        <div className="flex flex-wrap items-center gap-2">
          {active && run.status !== "stopping" && (
            <PillButton type="button" size="sm" variant="ghost" onClick={() => void stop()} disabled={busy}>
              <Square size={12} aria-hidden />
              {busy ? "Stopping…" : "Stop"}
            </PillButton>
          )}
          {run.usage?.totalTokens ? <span className="text-muted num text-[12px]">{run.usage.totalTokens.toLocaleString()} tokens</span> : null}
          {note && <span className="text-muted text-[12px]">{note}</span>}
        </div>
      )}
    </li>
  );
}

function DispatchForm({ projectId, taskId, onDone }: { projectId: number; taskId?: number; onDone: (r: RunView) => void }) {
  const [work, setWork] = useState("");
  const [profile, setProfile] = useState("");
  const [agents, setAgents] = useState<{ name: string; description: string | null }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loading = useRef(false);

  const loadAgents = async () => {
    if (agents || loading.current) return;
    loading.current = true;
    const r = await listAgentsAction();
    setAgents(r.ok ? r.data.agents.filter((a) => a.name !== "default") : []);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!work.trim()) return;
    setBusy(true);
    setMsg(null);
    const r = await dispatchAgentAction({ projectId, taskId, work, profile: profile || null });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: r.data.message });
    setWork("");
    onDone(r.data.run);
  }

  const id = `dispatch-${taskId ?? `p${projectId}`}`;
  return (
    <form onSubmit={submit} className="flex flex-col gap-2" onFocus={() => void loadAgents()}>
      <label htmlFor={id} className="sr-only">
        What should the agent do?
      </label>
      <textarea
        id={id}
        rows={2}
        className={cn(box, "resize-y")}
        placeholder={taskId ? "What should the agent do on this task?" : "What should the agent do? A task is created for it."}
        value={work}
        onChange={(e) => setWork(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit(e);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-profile`} className="text-muted text-[12px]">
          Agent
        </label>
        <select
          id={`${id}-profile`}
          className="bg-ground border-line text-text h-8 rounded-lg border px-2 text-[13px]"
          value={profile}
          onChange={(e) => setProfile(e.target.value)}
        >
          <option value="">default</option>
          {agents?.map((a) => (
            <option key={a.name} value={a.name} title={a.description ?? undefined}>
              {a.name}
            </option>
          ))}
        </select>
        <PillButton type="submit" size="sm" className="ml-auto" disabled={busy || !work.trim()}>
          {busy ? "Dispatching…" : "Dispatch agent"}
        </PillButton>
      </div>
      {msg && <p className={cn("m-0 text-[12px]", msg.ok ? "text-muted" : "text-accent")}>{msg.text}</p>}
    </form>
  );
}
