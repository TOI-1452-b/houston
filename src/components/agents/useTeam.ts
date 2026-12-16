"use client";
// Loads a project's agent team (GET /api/agents/team) for the roster and the pickers. One shared
// cache entry per project, so the roster, the task picker and the composer don't each ask Hermes;
// `reload()` after a change refreshes every user of that project.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { projectTeam } from "@/server/agents/team";

export type TeamData = Awaited<ReturnType<typeof projectTeam>>;
type Entry = { data: TeamData | null; error: string | null; loading: boolean; at: number };

const cache = new Map<number, Entry>();
const listeners = new Map<number, Set<() => void>>();
const EMPTY: Entry = { data: null, error: null, loading: false, at: 0 };
const FRESH_MS = 30_000;

function emit(id: number) {
  listeners.get(id)?.forEach((l) => l());
}

export async function loadTeam(projectId: number, force = false) {
  const cur = cache.get(projectId) ?? EMPTY;
  if (cur.loading || (!force && cur.data && Date.now() - cur.at < FRESH_MS)) return;
  cache.set(projectId, { ...cur, loading: true, error: null });
  emit(projectId);
  try {
    const res = await fetch(`/api/agents/team?projectId=${projectId}`, { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `Couldn't load agents (HTTP ${res.status}).`);
    cache.set(projectId, { data: body as TeamData, error: null, loading: false, at: Date.now() });
  } catch (e) {
    cache.set(projectId, { ...(cache.get(projectId) ?? EMPTY), loading: false, error: e instanceof Error ? e.message : String(e) });
  }
  emit(projectId);
}

/** `lazy`: don't load until `load()` is called (pickers load when they open). */
export function useTeam(projectId: number, { lazy = false }: { lazy?: boolean } = {}) {
  const subscribe = useCallback(
    (l: () => void) => {
      const set = listeners.get(projectId) ?? new Set();
      set.add(l);
      listeners.set(projectId, set);
      return () => set.delete(l);
    },
    [projectId],
  );
  const entry = useSyncExternalStore(
    subscribe,
    () => cache.get(projectId) ?? EMPTY,
    () => EMPTY,
  );
  useEffect(() => {
    if (!lazy) void loadTeam(projectId);
  }, [projectId, lazy]);
  return {
    ...entry,
    load: useCallback(() => loadTeam(projectId), [projectId]),
    reload: useCallback(() => loadTeam(projectId, true), [projectId]),
  };
}
