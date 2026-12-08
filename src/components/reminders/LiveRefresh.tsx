"use client";
// Keeps the Reminders page current: polls a cheap version marker every few seconds while
// the tab is visible and refreshes the server components when something changed
// (e.g. Done pressed in Telegram, a mail link, or a write from Claude via MCP).
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { versionAction } from "@/app/(app)/reminders/actions";

export function LiveRefresh({ intervalMs = 4000 }: { intervalMs?: number }) {
  const router = useRouter();
  const last = useRef<string | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const v = await versionAction();
        if (!alive) return;
        if (last.current !== null && v !== last.current) router.refresh();
        last.current = v;
      } catch {
        // offline or server restarting: try again next tick
      }
    };
    void tick();
    const t = setInterval(tick, intervalMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [router, intervalMs]);
  return null;
}
