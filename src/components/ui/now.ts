"use client";
// `useNow()`: the current time for relative labels ("synced 3 min ago") without a hydration
// mismatch. It is null during server rendering and hydration, then the client's time, refreshed
// every minute. Render the relative part only when it is not null.
import { useSyncExternalStore } from "react";

let now = 0;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!timer)
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 60_000);
  return () => {
    listeners.delete(fn);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = null;
      now = 0;
    }
  };
}

const getSnapshot = () => (now ||= Date.now());
const getServerSnapshot = () => null;

export function useNow(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
