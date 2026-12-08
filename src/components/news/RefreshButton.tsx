"use client";
import { useState, useTransition } from "react";
import { refreshFeedsAction, rescoreAction } from "@/app/(app)/news/actions";

/** Header button: fetch all sources now (same as MCP refresh_feeds). */
export function RefreshButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <button
      className="text-muted hover:text-text cursor-pointer font-mono text-[11px] disabled:cursor-wait"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await refreshFeedsAction();
          setMsg(`${r.added} new${r.failed ? ` · ${r.failed} failed` : ""}`);
        })
      }
    >
      {pending ? "Fetching…" : msg ? `Fetch now · ${msg}` : "Fetch now"}
    </button>
  );
}

/** Header button: re-score the last 24 h with the saved urgency settings (same as MCP rescore). */
export function RescoreButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <button
      className="text-muted hover:text-text cursor-pointer font-mono text-[11px] disabled:cursor-wait"
      disabled={pending}
      title="Apply the current prompt, rules and threshold to the last 24 hours"
      onClick={() =>
        start(async () => {
          const r = await rescoreAction();
          setMsg(r.ok ? `${r.rescored} re-scored` : r.error);
        })
      }
    >
      {pending ? "Re-scoring…" : msg ? `Re-score 24 h · ${msg}` : "Re-score 24 h"}
    </button>
  );
}
