"use client";
// The state of the task's latest agent run, next to its assignee (dispatch v2: assigning starts the
// work). Reloads when an assignment changes the runs and every 10 s while the run is active.
import { useCallback, useEffect, useState } from "react";
import { Chip } from "@/components/ui/primitives";
import type { RunView } from "@/server/agents/service";
import { STATUS } from "./AgentRuns";
import { useRunsChanged } from "./runsChanged";

/** The task's newest run; undefined when it couldn't be loaded. */
async function latestRun(taskId: number): Promise<RunView | null | undefined> {
  try {
    const res = await fetch(`/api/agents/runs?taskId=${taskId}&refresh=1`, { cache: "no-store" });
    if (!res.ok) return undefined;
    return ((await res.json()) as { runs: RunView[] }).runs[0] ?? null;
  } catch {
    return undefined;
  }
}

const ACTIVE = new Set(["queued", "running", "stopping", "waiting", "unknown"]);

export function AgentRunState({ taskId }: { taskId: number }) {
  const [run, setRun] = useState<RunView | null>(null);
  const load = useCallback(() => latestRun(taskId).then((r) => r !== undefined && setRun(r)), [taskId]);
  useEffect(() => {
    let alive = true;
    latestRun(taskId).then((r) => alive && r !== undefined && setRun(r));
    return () => {
      alive = false;
    };
  }, [taskId]);
  useRunsChanged(taskId, load);
  const active = !!run && ACTIVE.has(run.status);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => document.visibilityState === "visible" && void load(), 10_000);
    return () => clearInterval(id);
  }, [active, load]);

  if (!run) return null;
  const st = STATUS[run.status] ?? { label: run.status, tone: "neutral" as const };
  return (
    <span className="inline-flex shrink-0" title={run.error ?? `Run #${run.id}: ${st.label}`} data-agent-run-state={run.status}>
      <Chip tone={st.tone} dot>
        {st.label}
      </Chip>
    </span>
  );
}
