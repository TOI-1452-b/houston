// Thin HTTP client for the Hermes API server (VITA-154). No DB, no settings: callers pass the base
// URL and key, tests pass a fake `fetch`. The key goes only into the Authorization header; it is
// never put into an error message, a log line or a return value.
//
// Shapes follow hermesagent.com/docs (api-server, programmatic-integration, cron) for Hermes Agent
// v1.0.4. Routing: the default agent is unprefixed (`/v1/runs`), every other agent is served under
// `/p/<name>/v1/runs` and accepts ONLY its own API_SERVER_KEY (another agent's key answers 401).
// There is no endpoint that lists agents, so the registry is static (see config.ts).

import type { AgentRunStatus } from "@/db/schema/agents";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type HermesTarget = {
  baseUrl: string;
  /** Default `API_SERVER_KEY`, or the profile's own key for `/p/<profile>/` routes. */
  key?: string;
  /** Named profile → `/p/<profile>/…` prefix. null / "default" = unprefixed routes. */
  profile?: string | null;
  fetch?: FetchLike;
  timeoutMs?: number;
};

export type HermesErrorKind =
  | "unreachable" // DNS / connection refused
  | "timeout"
  | "auth" // 401 / 403
  | "not_found" // 404 (route missing on this gateway, or a run id of another profile)
  | "rate_limited" // 429: concurrent-run cap
  | "unavailable" // 503: gateway draining or storage unavailable
  | "conflict" // 409: idempotency_key_conflict, permission_denied, stale_generation, ...
  | "bad_request"
  | "http"; // anything else

export class HermesError extends Error {
  constructor(
    public kind: HermesErrorKind,
    message: string,
    public status?: number,
    /** Seconds, from Retry-After (429 / 503). */
    public retryAfter?: number,
    /** Hermes error code when the body names one (e.g. `idempotency_key_conflict`). */
    public code?: string,
  ) {
    super(message);
    this.name = "HermesError";
  }
}

export const DEFAULT_BASE_URL = "http://127.0.0.1:8642";

/** The user-facing messages of the dispatch ticket (English UI). Every HermesError starts with one. */
export const MSG = {
  auth: "Agent not authorised (key doesn't match this agent)",
  notFound: "Agent unknown: is the Hermes gateway running with the right HERMES_HOME?",
  unreachable: "Hermes not reachable",
} as const;

const agentLabel = (profile?: string | null) => `agent "${profile && profile !== "default" ? profile : "default"}"`;

/** Trims, drops trailing slashes, adds http:// when no scheme is given. Throws on garbage. */
export function normalizeBaseUrl(raw: string): string {
  let v = raw.trim() || DEFAULT_BASE_URL;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(v)?.[1]?.toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https") throw new Error("Use an http:// or https:// address.");
  if (!scheme) v = `http://${v}`;
  const u = new URL(v);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Use an http:// or https:// address.");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

const PROFILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const isValidProfileName = (p: string) => PROFILE_RE.test(p);

/** `/v1/runs` or `/p/<profile>/v1/runs`. */
export function routePath(path: string, profile?: string | null): string {
  if (!profile || profile === "default") return path;
  if (!isValidProfileName(profile)) throw new HermesError("bad_request", `Invalid profile name "${profile}".`);
  return `/p/${encodeURIComponent(profile)}${path}`;
}

function parseRetryAfter(v: string | null): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return n;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, Math.round((at - Date.now()) / 1000)) : undefined;
}

/** Error code + message out of whatever envelope Hermes uses (`{error:{code,message}}`, `{code}`, `{detail}`). */
function errorInfo(body: unknown): { code?: string; message?: string } {
  if (!body || typeof body !== "object") return typeof body === "string" && body ? { message: body.slice(0, 300) } : {};
  const b = body as Record<string, unknown>;
  const e = (typeof b.error === "object" && b.error ? b.error : b) as Record<string, unknown>;
  const code = [e.code, e.type, b.code].find((x) => typeof x === "string") as string | undefined;
  const message = [e.message, b.message, b.detail, typeof b.error === "string" ? b.error : undefined].find(
    (x) => typeof x === "string",
  ) as string | undefined;
  return { code, message: message?.slice(0, 300) };
}

export type HermesResponse<T> = { status: number; body: T; headers: Headers };

/** One request. Throws HermesError for network errors and non-2xx answers. */
export async function hermesRequest<T = unknown>(
  t: HermesTarget,
  method: "GET" | "POST",
  path: string,
  opts: { body?: unknown; headers?: Record<string, string>; auth?: boolean } = {},
): Promise<HermesResponse<T>> {
  const f = t.fetch ?? fetch;
  const url = `${t.baseUrl}${routePath(path, t.profile)}`;
  const headers: Record<string, string> = { Accept: "application/json", ...opts.headers };
  if (opts.auth !== false && t.key) headers.Authorization = `Bearer ${t.key}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await f(url, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(t.timeoutMs ?? 8000),
      cache: "no-store",
    });
  } catch (e) {
    const name = (e as { name?: string }).name;
    if (name === "TimeoutError" || name === "AbortError")
      throw new HermesError("timeout", `${MSG.unreachable}: no answer from ${t.baseUrl} within ${Math.round((t.timeoutMs ?? 8000) / 1000)} s.`);
    throw new HermesError("unreachable", `${MSG.unreachable} at ${t.baseUrl} (connection refused or DNS).`);
  }
  const text = await res.text().catch(() => "");
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {}
  if (res.ok) return { status: res.status, body: body as T, headers: res.headers };

  const { code, message } = errorInfo(body);
  const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
  const detail = message ? ` Hermes said: ${message}` : "";
  const s = res.status;
  const who = agentLabel(t.profile);
  if (s === 401 || s === 403) throw new HermesError("auth", `${MSG.auth} (${who}).`, s, undefined, code);
  if (s === 404) throw new HermesError("not_found", `${MSG.notFound} (${who}, ${path})`, s, undefined, code);
  if (s === 429)
    throw new HermesError("rate_limited", `Hermes is at its concurrent-run limit.${detail}`, s, retryAfter, code);
  if (s === 503) throw new HermesError("unavailable", `${MSG.unreachable}: the gateway is draining or restarting.${detail}`, s, retryAfter, code);
  if (s === 409) throw new HermesError("conflict", `Hermes refused the request (${code ?? "conflict"}).${detail}`, s, undefined, code);
  if (s === 400 || s === 422) throw new HermesError("bad_request", `Hermes rejected the request.${detail}`, s, undefined, code);
  throw new HermesError("http", `Hermes answered HTTP ${s}.${detail}`, s, retryAfter, code);
}

/* ---------------- Endpoints ---------------- */

export type Capabilities = {
  platform?: string;
  model?: string;
  version?: string;
  features: Record<string, unknown>;
  raw: Record<string, unknown>;
};

export async function getHealth(t: HermesTarget): Promise<{ status: string }> {
  const r = await hermesRequest<{ status?: string } | string>(t, "GET", "/health", { auth: false });
  const status = typeof r.body === "object" && r.body?.status ? String(r.body.status) : "ok";
  return { status };
}

export async function getCapabilities(t: HermesTarget): Promise<Capabilities> {
  const r = await hermesRequest<Record<string, unknown>>(t, "GET", "/v1/capabilities");
  const raw = r.body && typeof r.body === "object" ? r.body : {};
  const features = raw.features && typeof raw.features === "object" ? (raw.features as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return { platform: str(raw.platform), model: str(raw.model), version: str(raw.version), features, raw };
}

/** A feature flag counts as on when it is `true` or an object with `enabled !== false` / `supported`. */
export function featureOn(features: Record<string, unknown>, name: string): boolean {
  const v = features[name];
  if (v === true) return true;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return o.enabled !== false && o.supported !== false;
  }
  return false;
}

export type RunCreated = { runId: string; status: string; replayed: boolean };

/** `POST …/v1/runs` with body `{input}` and a mandatory, unique `Idempotency-Key`. Never polls. */
export async function createRun(t: HermesTarget, body: { input: string }, idempotencyKey: string): Promise<RunCreated> {
  if (!idempotencyKey) throw new HermesError("bad_request", "An Idempotency-Key is required.");
  const r = await hermesRequest<Record<string, unknown>>(t, "POST", "/v1/runs", {
    body,
    headers: { "Idempotency-Key": idempotencyKey },
  });
  const b = r.body ?? {};
  const runId = b.run_id ?? b.id;
  if (typeof runId !== "string") throw new HermesError("http", "Hermes accepted the run but returned no run_id.", r.status);
  return {
    runId,
    status: typeof b.status === "string" ? b.status : "started",
    replayed: r.headers.get("idempotency-replayed") === "true",
  };
}

export type RunInfo = {
  runId: string;
  status: string;
  output: string | null;
  error: string | null;
  usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | null;
  shutdownRequestedAt: Date | null;
  /** For `resolve-unknown` (only present on `unknown` runs). */
  admission: { admissionId: string; executionGeneration: number } | null;
};

function outputText(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v;
  // Responses-style output: [{content:[{type:"output_text", text}]}]
  if (Array.isArray(v)) {
    const parts: string[] = [];
    for (const item of v) {
      if (typeof item === "string") parts.push(item);
      else if (item && typeof item === "object") {
        const o = item as Record<string, unknown>;
        if (typeof o.text === "string") parts.push(o.text);
        if (Array.isArray(o.content)) for (const c of o.content) if (c && typeof c.text === "string") parts.push(c.text);
      }
    }
    return parts.length ? parts.join("\n") : JSON.stringify(v);
  }
  if (typeof v === "object" && typeof (v as { text?: unknown }).text === "string") return (v as { text: string }).text;
  return JSON.stringify(v);
}

export function parseRun(b: Record<string, unknown>, fallbackId: string): RunInfo {
  const u = (b.usage && typeof b.usage === "object" ? b.usage : null) as Record<string, unknown> | null;
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const sd = b.shutdown_requested_at;
  const adm = (b.admission && typeof b.admission === "object" ? b.admission : b) as Record<string, unknown>;
  const admissionId = adm.admission_id;
  const gen = adm.execution_generation;
  const err = b.error;
  return {
    runId: typeof b.run_id === "string" ? b.run_id : fallbackId,
    status: typeof b.status === "string" ? b.status : "unknown",
    output: outputText(b.output),
    error: typeof err === "string" ? err : err && typeof err === "object" ? (errorInfo(b).message ?? null) : null,
    usage: u ? { inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens), totalTokens: num(u.total_tokens) } : null,
    shutdownRequestedAt:
      typeof sd === "number" ? new Date(sd * 1000) : typeof sd === "string" && Date.parse(sd) ? new Date(sd) : null,
    admission:
      typeof admissionId === "string" && typeof gen === "number" ? { admissionId, executionGeneration: gen } : null,
  };
}

export async function getRun(t: HermesTarget, runId: string): Promise<RunInfo> {
  const r = await hermesRequest<Record<string, unknown>>(t, "GET", `/v1/runs/${encodeURIComponent(runId)}`);
  return parseRun(r.body ?? {}, runId);
}

export async function stopRun(t: HermesTarget, runId: string): Promise<{ status: string }> {
  const r = await hermesRequest<Record<string, unknown>>(t, "POST", `/v1/runs/${encodeURIComponent(runId)}/stop`, {
    body: {},
  });
  return { status: typeof r.body?.status === "string" ? r.body.status : "stopping" };
}

/**
 * Acknowledges an `unknown` run (Hermes lost it, e.g. the gateway restarted mid-turn). Settles as
 * `interrupted`. Sends `admission_id` / `execution_generation` when the run GET exposed them, else
 * an empty body (Hermes then resolves the latest generation).
 */
export async function resolveUnknown(
  t: HermesTarget,
  runId: string,
  admission: { admissionId: string; executionGeneration: number } | null,
): Promise<{ outcome: string }> {
  const r = await hermesRequest<Record<string, unknown>>(
    t,
    "POST",
    `/v1/runs/${encodeURIComponent(runId)}/resolve-unknown`,
    { body: admission ? { admission_id: admission.admissionId, execution_generation: admission.executionGeneration } : {} },
  );
  return { outcome: typeof r.body?.outcome === "string" ? r.body.outcome : "interrupted" };
}

/* ---- Interactive run controls (modelled for later wiring; the dashboard doesn't use them yet) ---- */

const runPath = (runId: string, action: string) => `/v1/runs/${encodeURIComponent(runId)}/${action}`;

/** `POST …/runs/{id}/steer`: adds guidance to a running turn. */
export async function steerRun(t: HermesTarget, runId: string, text: string): Promise<{ status: string }> {
  const r = await hermesRequest<Record<string, unknown>>(t, "POST", runPath(runId, "steer"), { body: { input: text } });
  return { status: typeof r.body?.status === "string" ? r.body.status : "accepted" };
}

/** `POST …/runs/{id}/approval`: answers a `waiting_for_approval` run. */
export async function answerApproval(
  t: HermesTarget,
  runId: string,
  answer: { approved: boolean; approvalId?: string; reason?: string },
): Promise<{ status: string }> {
  const r = await hermesRequest<Record<string, unknown>>(t, "POST", runPath(runId, "approval"), {
    body: { approved: answer.approved, ...(answer.approvalId ? { approval_id: answer.approvalId } : {}), ...(answer.reason ? { reason: answer.reason } : {}) },
  });
  return { status: typeof r.body?.status === "string" ? r.body.status : "accepted" };
}

/** `POST …/runs/{id}/clarify`: answers a `waiting_for_clarification` run. */
export async function answerClarify(t: HermesTarget, runId: string, text: string, clarifyId?: string): Promise<{ status: string }> {
  const r = await hermesRequest<Record<string, unknown>>(t, "POST", runPath(runId, "clarify"), {
    body: { answer: text, ...(clarifyId ? { clarify_id: clarifyId } : {}) },
  });
  return { status: typeof r.body?.status === "string" ? r.body.status : "accepted" };
}

export type RunEvent = { event: string; data: unknown; id?: string };

/** Parses a Server-Sent-Events chunk stream into events (`event:`, `data:`, `id:`; blank line ends one). */
export function parseSse(buffer: string): { events: RunEvent[]; rest: string } {
  const events: RunEvent[] = [];
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    let event = "message";
    let id: string | undefined;
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      const i = line.indexOf(":");
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
      if (field === "event") event = value;
      else if (field === "data") data.push(value);
      else if (field === "id") id = value;
    }
    if (!data.length) continue;
    const raw = data.join("\n");
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {}
    events.push({ event, data: parsed, ...(id ? { id } : {}) });
  }
  return { events, rest };
}

/**
 * `GET …/runs/{id}/events` (SSE): live progress for the dashboard only. Yields events until the
 * stream ends or `signal` aborts. Never used for dispatch or the worker (they read `GET …/runs/{id}`).
 */
export async function* runEvents(t: HermesTarget, runId: string, signal?: AbortSignal): AsyncGenerator<RunEvent> {
  const f = t.fetch ?? fetch;
  const url = `${t.baseUrl}${routePath(runPath(runId, "events"), t.profile)}`;
  let res: Response;
  try {
    res = await f(url, {
      headers: { Accept: "text/event-stream", ...(t.key ? { Authorization: `Bearer ${t.key}` } : {}) },
      signal,
      cache: "no-store",
    });
  } catch {
    throw new HermesError("unreachable", `${MSG.unreachable} at ${t.baseUrl}.`);
  }
  if (!res.ok || !res.body) {
    const who = agentLabel(t.profile);
    if (res.status === 401 || res.status === 403) throw new HermesError("auth", `${MSG.auth} (${who}).`, res.status);
    if (res.status === 404) throw new HermesError("not_found", `${MSG.notFound} (${who})`, res.status);
    throw new HermesError("http", `Hermes answered HTTP ${res.status} for the event stream.`, res.status);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const { events, rest } = parseSse(buf);
    buf = rest;
    for (const e of events) yield e;
  }
  const { events } = parseSse(`${buf}\n\n`);
  for (const e of events) yield e;
}

export type JobInput = {
  prompt: string;
  schedule: string;
  name?: string;
  skills?: string[];
  deliver?: string;
  timezone?: string;
};

/** `POST /api/jobs` (cron). Same shape as `hermes cron`. */
export async function createJob(t: HermesTarget, job: JobInput): Promise<{ jobId: string | null; raw: unknown }> {
  const r = await hermesRequest<Record<string, unknown>>(t, "POST", "/api/jobs", { body: job });
  const b = (r.body ?? {}) as Record<string, unknown>;
  const inner = (b.job && typeof b.job === "object" ? b.job : b) as Record<string, unknown>;
  const id = inner.id ?? inner.job_id;
  return { jobId: typeof id === "string" || typeof id === "number" ? String(id) : null, raw: b };
}

/* ---------------- Status mapping ---------------- */


export const TERMINAL: AgentRunStatus[] = ["completed", "failed", "cancelled", "interrupted"];
export const isTerminal = (s: AgentRunStatus) => TERMINAL.includes(s);

/** Hermes run status → Houston status. Unrecognised values stay `running` (non-terminal, keep polling). */
export function mapStatus(s: string): AgentRunStatus {
  switch (s) {
    case "queued":
    case "pending":
      return "queued";
    case "started":
    case "running":
    case "in_progress":
      return "running";
    case "stopping":
      return "stopping";
    case "waiting_for_approval":
    case "waiting_for_clarification":
    case "requires_action":
      return "waiting";
    case "completed":
    case "succeeded":
      return "completed";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    case "unknown":
      return "unknown";
    default:
      return "running";
  }
}
