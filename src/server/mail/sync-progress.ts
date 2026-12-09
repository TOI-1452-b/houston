// Engine bookkeeping kept next to the connector cursor in mail_accounts.sync_state under
// `engine` (no extra columns): import progress and rate-limit pauses. Pure functions, no DB.
import { backoffDelay, retryEnv } from "./connectors/oauth";

export const ENGINE_KEY = "engine";

export type EngineState = {
  /** First import (or an older-mail import) still running. */
  importing?: boolean;
  /** Messages imported by the current / last import. */
  imported?: number;
  /** epoch ms: the provider asked us to slow down; no sync before this. */
  pausedUntil?: number;
  /** Consecutive rate-limit pauses (drives the backoff). */
  pauses?: number;
  /** Provider message of the last pause (for logs / tooltips, not shown as an error). */
  pauseReason?: string;
};

/** Pause after a rate limit: Retry-After if longer, else 1 min · 2^(n-1) with jitter, max 30 min. */
export const PAUSE_BASE_MS = 60_000;
export const PAUSE_CAP_MS = 30 * 60_000;

/** Splits sync_state into the connector's cursor and the engine's bookkeeping. */
export function splitSyncState(s: Record<string, unknown> | null | undefined): {
  cursor: Record<string, unknown>;
  engine: EngineState;
} {
  const { [ENGINE_KEY]: raw, ...cursor } = s ?? {};
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  return {
    cursor,
    engine: {
      importing: o.importing === true ? true : undefined,
      imported: num(o.imported),
      pausedUntil: num(o.pausedUntil),
      pauses: num(o.pauses),
      pauseReason: typeof o.pauseReason === "string" ? o.pauseReason : undefined,
    },
  };
}

export function joinSyncState(cursor: Record<string, unknown>, engine: EngineState): Record<string, unknown> {
  const e = Object.fromEntries(Object.entries(engine).filter(([, v]) => v !== undefined));
  return Object.keys(e).length ? { ...cursor, [ENGINE_KEY]: e } : { ...cursor };
}

/** Next pause after a rate limit. */
export function pauseAfterRateLimit(
  engine: EngineState,
  retryAfterMs: number | null | undefined,
  reason: string,
  now = retryEnv.now(),
  random = retryEnv.random(),
): EngineState {
  const pauses = (engine.pauses ?? 0) + 1;
  const backoff = backoffDelay(pauses, { baseMs: PAUSE_BASE_MS, capMs: PAUSE_CAP_MS }, random);
  // Never shorter than Retry-After; jitter keeps several accounts from hitting Gmail in lockstep.
  const wait = Math.max(retryAfterMs ?? 0, backoff, PAUSE_BASE_MS / 2);
  return { ...engine, pauses, pausedUntil: now + wait, pauseReason: reason.slice(0, 300) };
}

export function isPaused(engine: EngineState, now = retryEnv.now()): boolean {
  return !!engine.pausedUntil && engine.pausedUntil > now;
}

/** What the UI shows about a running sync. */
export type SyncProgress = {
  importing: boolean;
  imported: number;
  /** ISO time the rate-limit pause ends, or null. */
  pausedUntil: string | null;
};

export function syncProgress(syncState: Record<string, unknown> | null | undefined, now = Date.now()): SyncProgress {
  const { engine } = splitSyncState(syncState);
  return {
    importing: !!engine.importing,
    imported: engine.imported ?? 0,
    pausedUntil: isPaused(engine, now) ? new Date(engine.pausedUntil!).toISOString() : null,
  };
}

/** Text a needs_auth account was parked with by older builds that read rate limits as auth errors. */
export const QUOTA_ERROR_PATTERN = "(quota exceeded|rate ?limit|RESOURCE_EXHAUSTED|throttl|too many requests)";
