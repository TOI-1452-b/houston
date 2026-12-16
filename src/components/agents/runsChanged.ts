"use client";
// A tiny signal (dispatch v2): "this task's agent runs changed" (an assignment just started, stopped
// or replaced a run). Run lists and the run-state chip reload on it instead of waiting for a poll.
import { useEffect } from "react";

const EVENT = "houston:agent-runs-changed";

export function announceRunsChanged(taskId: number) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { taskId } }));
}

export function useRunsChanged(taskId: number | undefined, onChange: () => void) {
  useEffect(() => {
    if (!taskId) return;
    const h = (e: Event) => (e as CustomEvent<{ taskId: number }>).detail?.taskId === taskId && onChange();
    window.addEventListener(EVENT, h);
    return () => window.removeEventListener(EVENT, h);
  }, [taskId, onChange]);
}
