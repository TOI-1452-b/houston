"use client";
import { useSyncExternalStore } from "react";

// The server usually runs in UTC (container), the viewer usually not: render the browser's local time
// once hydrated, UTC on the server (no hydration mismatch). Re-renders every 15 s for the countdown.

function subscribe(cb: () => void) {
  const t = setInterval(cb, 15_000);
  return () => clearInterval(t);
}

const clock = (iso: string, timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZoneName: "short", timeZone }).format(
    new Date(iso),
  );

/** Minutes left until `iso` (rounded up), 0 when passed. Client only; null on the server. */
export function useMinutesLeft(iso: string | null): number | null {
  return useSyncExternalStore(
    subscribe,
    () => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000)) : null),
    () => null,
  );
}

/** "14:14 CET (26 min left)". */
export function SetupWindowTime({ iso }: { iso: string }) {
  const text = useSyncExternalStore(
    subscribe,
    () => clock(iso),
    () => clock(iso, "UTC"),
  );
  const left = useMinutesLeft(iso);
  return (
    <>
      <time dateTime={iso} className="num text-text font-mono">
        {text}
      </time>
      {left !== null && left > 0 && <span className="num whitespace-nowrap"> ({left} min left)</span>}
    </>
  );
}
