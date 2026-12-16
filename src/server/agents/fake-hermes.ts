// Test helper (VITA-154): an in-memory Hermes API server behind a `fetch`-compatible function.
// Only imported by tests.
import type { FetchLike } from "./hermes";

export type FakeRun = {
  run_id: string;
  status: string;
  output?: unknown;
  usage?: Record<string, number>;
  error?: string;
  shutdown_requested_at?: number;
  admission_id?: string;
  execution_generation?: number;
  profile: string | null;
  key: string;
  body: Record<string, unknown>;
};

export type FakeHermesOptions = {
  key?: string;
  profileKeys?: Record<string, string>;
  /** Respond 429 to this many POST /v1/runs before accepting. */
  rateLimit?: number;
  retryAfter?: string;
  /** Routes that answer 404 (old gateway). */
  missing?: string[];
  /** Throw like a network error (connection refused). */
  down?: boolean;
  /** Never answer (honours the abort signal). */
  hang?: boolean;
  features?: Record<string, unknown>;
  profiles?: unknown;
  status?: unknown;
  /** Named profiles the gateway routes under /p/<name>/; others answer 404. Omitted = all. */
  servedProfiles?: string[];
  /** Extra fields in a named profile's /v1/capabilities answer (e.g. `description`). */
  profileCapabilities?: Record<string, Record<string, unknown>>;
  /** Named profiles whose routes never answer (honours the abort signal). */
  hangProfiles?: string[];
  /** resolve-unknown answers 503. */
  resolveFails?: boolean;
};

export type Call = { method: string; path: string; profile: string | null; auth: string | null; headers: Record<string, string>; body: unknown };

export function fakeHermes(o: FakeHermesOptions = {}) {
  const key = o.key ?? "default-key-0000000000000001";
  const runs = new Map<string, FakeRun>();
  const calls: Call[] = [];
  let limit = o.rateLimit ?? 0;
  let n = 0;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  const fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    let path = u.pathname;
    let profile: string | null = null;
    const m = /^\/p\/([^/]+)(\/.*)$/.exec(path);
    if (m) [profile, path] = [decodeURIComponent(m[1]), m[2]];
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const method = init?.method ?? "GET";
    calls.push({ method, path, profile, auth: headers.authorization ?? null, headers, body });
    if (o.down) throw new TypeError("fetch failed");
    if (o.hang || (profile && o.hangProfiles?.includes(profile)))
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" }))),
      );
    if (profile && o.servedProfiles && !o.servedProfiles.includes(profile)) return json(404, { error: { message: "Not Found" } });
    if (o.missing?.includes(path)) return json(404, { error: { message: "Not Found" } });
    if (path === "/health") return json(200, { status: "ok" });
    const want = profile ? o.profileKeys?.[profile] : key;
    if (!want || headers.authorization !== `Bearer ${want}`) return json(401, { error: { code: "unauthorized", message: "Invalid API key" } });

    if (path === "/v1/capabilities")
      return json(200, {
        object: "hermes.api_server.capabilities",
        platform: "hermes-agent",
        model: "test-model",
        features: o.features ?? { run_submission: true, run_status: true, run_stop: true },
        ...(profile ? o.profileCapabilities?.[profile] : {}),
      });
    if (path === "/v1/profiles") return json(200, o.profiles ?? { profiles: [] });
    if (path === "/api/status") return json(200, o.status ?? {});
    if (path === "/api/jobs" && method === "POST") return json(201, { job: { id: "job_42", ...(body as object) } });
    if (path === "/v1/runs" && method === "POST") {
      if (limit > 0) {
        limit--;
        return json(429, { error: { message: "Too many concurrent runs (max 10)" } }, o.retryAfter ? { "retry-after": o.retryAfter } : {});
      }
      const k = headers["idempotency-key"];
      for (const r of runs.values()) {
        if (r.key !== k) continue;
        if (JSON.stringify(r.body) !== JSON.stringify(body)) return json(409, { error: { code: "idempotency_key_conflict" } });
        return json(202, { run_id: r.run_id, status: "started" }, { "idempotency-replayed": "true" });
      }
      const run_id = `run_${++n}`;
      runs.set(run_id, { run_id, status: "running", profile, key: k, body: body as Record<string, unknown> });
      return json(202, { run_id, status: "started" });
    }
    const r = /^\/v1\/runs\/([^/]+)(\/stop|\/resolve-unknown|\/steer|\/approval|\/clarify|\/events)?$/.exec(path);
    if (r) {
      const run = runs.get(r[1]);
      if (!run || run.profile !== profile) return json(404, { error: { message: "run not found" } });
      if (r[2] === "/steer" || r[2] === "/approval" || r[2] === "/clarify") return json(200, { status: "accepted" });
      if (r[2] === "/events")
        return new Response(
          `event: run.progress\ndata: {"text":"working"}\n\n: keep-alive\n\nevent: run.completed\ndata: {"status":"completed"}\n\n`,
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      if (r[2] === "/stop") {
        run.status = "cancelled";
        return json(200, { status: "stopping" });
      }
      if (r[2] === "/resolve-unknown") {
        const b = body as { admission_id?: string; execution_generation?: number };
        if (o.resolveFails) return json(503, { error: { message: "store unavailable" } });
        // With admission fields they must match; without, Hermes resolves the latest generation.
        if (b.admission_id !== undefined && (b.admission_id !== run.admission_id || b.execution_generation !== run.execution_generation))
          return json(409, { error: { code: "stale_generation" } });
        run.status = "interrupted";
        return json(200, { outcome: "interrupted", run_id: run.run_id });
      }
      const pub: Record<string, unknown> = { ...run };
      for (const k of ["key", "body", "profile"]) delete pub[k];
      return json(200, { object: "hermes.run", ...pub });
    }
    return json(404, { error: { message: "Not Found" } });
  };

  return { fetch, runs, calls, key };
}
