"use client";
import { useState, useTransition } from "react";
import { refreshFeedsAction } from "@/app/(app)/news/actions";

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
