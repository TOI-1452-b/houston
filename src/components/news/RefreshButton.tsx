"use client";
// Title-row actions of the News page (VITA-144): Re-score and Fetch now. Each shows its state at
// once (spinner text) and its result for a few seconds, then goes back to its label.
import { useEffect, useState, useTransition } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { PillButton } from "@/components/ui/primitives";
import { refreshFeedsAction, rescoreAction } from "@/app/(app)/news/actions";

function useFlash(ms = 5000) {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), ms);
    return () => clearTimeout(t);
  }, [msg, ms]);
  return [msg, setMsg] as const;
}

/** Fetch all sources now (same as MCP refresh_feeds). */
export function RefreshButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useFlash();
  return (
    <PillButton
      variant="primary"
      size="sm"
      disabled={pending}
      aria-live="polite"
      className="disabled:cursor-wait"
      onClick={() =>
        start(async () => {
          const r = await refreshFeedsAction();
          setMsg(r.failed ? `${r.added} new, ${r.failed} failed` : r.added ? `${r.added} new` : "Nothing new");
        })
      }
    >
      <RefreshCw size={14} aria-hidden className={pending ? "animate-spin" : undefined} />
      {pending ? "Fetching…" : (msg ?? "Fetch now")}
    </PillButton>
  );
}

/** Re-score the last 24 h with the saved prompt, rules and threshold (same as MCP rescore). */
export function RescoreButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useFlash();
  const [error, setError] = useState<string | null>(null);
  return (
    <PillButton
      variant="outline"
      size="sm"
      disabled={pending}
      aria-live="polite"
      className="disabled:cursor-wait"
      title={error ?? "Re-score: apply the current prompt, rules and threshold to the last 24 hours"}
      onClick={() =>
        start(async () => {
          const r = await rescoreAction();
          setError(r.ok ? (r.note ?? null) : r.error);
          setMsg(!r.ok ? "Re-score failed" : r.method === "reweighted" ? "Rules re-applied, no API key" : `${r.rescored} re-scored`);
        })
      }
    >
      <Sparkles size={14} aria-hidden />
      {pending ? "Re-scoring…" : (msg ?? "Re-score")}
    </PillButton>
  );
}
