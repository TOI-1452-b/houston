// Thin HTTP client for the Hermes API server (VITA-154). No DB, no settings: callers pass the base
// URL and key, tests pass a fake `fetch`. The key goes only into the Authorization header; it is
// never put into an error message, a log line or a return value.
//
// Shapes follow hermesagent.com/docs (api-server, programmatic-integration, cron). `/v1/profiles`
// and `/api/status` are not documented there, so their parsing is deliberately lenient.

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
      throw new HermesError("timeout", `Hermes did not answer within ${Math.round((t.timeoutMs ?? 8000) / 1000)} s.`);
    throw new HermesError("unreachable", `Hermes is not reachable at ${t.baseUrl}.`);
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
  if (s === 401 || s === 403)
    throw new HermesError(
      "auth",
      t.profile && t.profile !== "default"
        ? `Hermes rejected the key for profile "${t.profile}". Named profiles need their own API_SERVER_KEY.`
        : "Hermes rejected the API key (API_SERVER_KEY).",
      s,
      undefined,
      code,
    );
  if (s === 404) throw new HermesError("not_found", `Not found on this Hermes gateway (${path}).`, s, undefined, code);
  if (s === 429)
    throw new HermesError("rate_limited", `Hermes is at its concurrent-run limit.${detail}`, s, retryAfter, code);
  if (s === 503) throw new HermesError("unavailable", `Hermes is temporarily unavailable.${detail}`, s, retryAfter, code);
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

export type RosterProfile = { name: string; description: string | null; isDefault: boolean };

const nameOf = (x: unknown): string | null => {
  if (typeof x === "string") return x;
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    const n = o.name ?? o.id ?? o.profile;
    return typeof n === "string" ? n : null;
  }
  return null;
};

const listOf = (body: unknown, keys: string[]): unknown[] => {
  if (Array.isArray(body)) return body;
  if (body && typeof body === "object") {
    for (const k of keys) {
      const v = (body as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v;
      if (v && typeof v === "object") return Object.entries(v).map(([name, o]) => ({ name, ...(o as object) }));
    }
  }
  return [];
};

/** `GET /v1/profiles` (only when `features.profile_roster`). Installed agents, not necessarily served. */
export async function getProfiles(t: HermesTarget): Promise<RosterProfile[]> {
  const r = await hermesRequest(t, "GET", "/v1/profiles");
  return listOf(r.body, ["profiles", "data", "items"])
    .map((p) => {
      const name = nameOf(p);
      if (!name) return null;
      const o = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      return {
        name,
        description: typeof o.description === "string" ? o.description : null,
        isDefault: o.default === true || o.is_default === true || name === "default",
      };
    })
    .filter((x): x is RosterProfile => !!x);
}

export type GatewayStatus = { served: string[] | null; parked: string[] };

/** `GET /api/status`: which profiles the gateway actually serves (`gateway_shared_with`) and which are parked. */
export async function getGatewayStatus(t: HermesTarget): Promise<GatewayStatus> {
  const r = await hermesRequest<Record<string, unknown>>(t, "GET", "/api/status");
  const b = (r.body && typeof r.body === "object" ? r.body : {}) as Record<string, unknown>;
  const gw = (b.gateway && typeof b.gateway === "object" ? b.gateway : {}) as Record<string, unknown>;
  const pick = (k: string) => (k in b ? b[k] : gw[k]);
  const names = (v: unknown) => listOf(Array.isArray(v) ? v : { v }, ["v"]).map(nameOf).filter((x): x is string => !!x);
  const shared = pick("gateway_shared_with");
  return { served: shared === undefined ? null : names(shared), parked: names(pick("parked_profiles") ?? []) };
}

export type RunCreated = { runId: string; status: string; replayed: boolean };

export async function createRun(
  t: HermesTarget,
  body: { input: string; session_id: string; instructions?: string },
  idempotencyKey: string,
): Promise<RunCreated> {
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

/** Acknowledges an `unknown` run so later turns of its session are not blocked. Settles as `interrupted`. */
export async function resolveUnknown(
  t: HermesTarget,
  runId: string,
  admission: { admissionId: string; executionGeneration: number },
): Promise<{ outcome: string }> {
  const r = await hermesRequest<Record<string, unknown>>(
    t,
    "POST",
    `/v1/runs/${encodeURIComponent(runId)}/resolve-unknown`,
    { body: { admission_id: admission.admissionId, execution_generation: admission.executionGeneration } },
  );
  return { outcome: typeof r.body?.outcome === "string" ? r.body.outcome : "interrupted" };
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
