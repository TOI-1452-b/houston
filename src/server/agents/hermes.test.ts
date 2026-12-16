// Hermes HTTP client and connection test against a fake Hermes (VITA-154, dispatch v2). No network, no DB.
import { describe, expect, it } from "vitest";
import { probeAgents, runConnectionTest } from "./connection";
import { fakeHermes } from "./fake-hermes";
import {
  HermesError,
  MSG,
  answerApproval,
  answerClarify,
  createJob,
  createRun,
  getCapabilities,
  getHealth,
  getRun,
  isTerminal,
  mapStatus,
  normalizeBaseUrl,
  parseRun,
  parseSse,
  resolveUnknown,
  routePath,
  runEvents,
  steerRun,
  stopRun,
} from "./hermes";

const BASE = "http://hermes.test:8642";
const OUTREACH_KEY = "outreach-key-000000000001";

async function caught(p: Promise<unknown>): Promise<HermesError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HermesError) return e;
    throw e;
  }
  throw new Error("expected a HermesError");
}

describe("hermes client: routing and keys", () => {
  it("normalizes base URLs", () => {
    expect(normalizeBaseUrl("")).toBe("http://127.0.0.1:8642");
    expect(normalizeBaseUrl(" 127.0.0.1:8642/ ")).toBe("http://127.0.0.1:8642");
    expect(normalizeBaseUrl("hermes-agent-w0rfxb1gl2nypfwunw5owxop:8642")).toBe("http://hermes-agent-w0rfxb1gl2nypfwunw5owxop:8642");
    expect(() => normalizeBaseUrl("ftp://x")).toThrow();
  });

  it("default is unprefixed, every other agent goes under /p/<name>/", () => {
    expect(routePath("/v1/runs", null)).toBe("/v1/runs");
    expect(routePath("/v1/runs", "default")).toBe("/v1/runs");
    expect(routePath("/v1/runs/r1/stop", "deeptech-outreach")).toBe("/p/deeptech-outreach/v1/runs/r1/stop");
    expect(() => routePath("/v1/runs", "../etc")).toThrow(HermesError);
  });

  it("each agent's routes carry ONLY its own key; cross-using keys is a 401", async () => {
    const h = fakeHermes({ profileKeys: { "deeptech-outreach": OUTREACH_KEY } });
    const outreach = { baseUrl: BASE, key: OUTREACH_KEY, profile: "deeptech-outreach", fetch: h.fetch };
    const def = { baseUrl: BASE, key: h.key, fetch: h.fetch };
    const a = await createRun(outreach, { input: "x" }, "k-outreach");
    expect(h.calls.at(-1)).toMatchObject({ path: "/v1/runs", profile: "deeptech-outreach", auth: `Bearer ${OUTREACH_KEY}` });
    await createRun(def, { input: "y" }, "k-default");
    expect(h.calls.at(-1)).toMatchObject({ path: "/v1/runs", profile: null, auth: `Bearer ${h.key}` });
    // status, stop and resolve-unknown use the same prefix and key
    await getRun(outreach, a.runId);
    await stopRun(outreach, a.runId);
    for (const c of h.calls.slice(-2)) expect(c).toMatchObject({ profile: "deeptech-outreach", auth: `Bearer ${OUTREACH_KEY}` });
    // The default key on /p/<name>/ is rejected, and so is the agent key on the default route.
    const e1 = await caught(createRun({ ...outreach, key: h.key }, { input: "x" }, "k2"));
    expect(e1.kind).toBe("auth");
    const e2 = await caught(createRun({ ...def, key: OUTREACH_KEY }, { input: "x" }, "k3"));
    expect(e2.kind).toBe("auth");
  });

  it("health needs no auth; capabilities sends the bearer key", async () => {
    const h = fakeHermes();
    expect(await getHealth({ baseUrl: BASE, fetch: h.fetch })).toEqual({ status: "ok" });
    expect(h.calls[0].auth).toBeNull();
    const caps = await getCapabilities({ baseUrl: BASE, key: h.key, fetch: h.fetch });
    expect(caps.platform).toBe("hermes-agent");
    expect(h.calls[1].auth).toBe(`Bearer ${h.key}`);
  });
});

describe("hermes client: error mapping", () => {
  it("401 → 'Agent not authorised', never leaking the key", async () => {
    const h = fakeHermes();
    const e = await caught(getCapabilities({ baseUrl: BASE, key: "wrong-key-SECRET-VALUE", profile: "deeptech-outreach", fetch: h.fetch }));
    expect(e.kind).toBe("auth");
    expect(e.message).toContain(MSG.auth);
    expect(e.message).toContain("deeptech-outreach");
    expect(e.message).not.toContain("SECRET-VALUE");
  });

  it("404 → 'Agent unknown: … HERMES_HOME?'", async () => {
    const h = fakeHermes({ profileKeys: { ghost: "ghost-key-00000000000001" }, servedProfiles: [] });
    const e = await caught(createRun({ baseUrl: BASE, key: "ghost-key-00000000000001", profile: "ghost", fetch: h.fetch }, { input: "x" }, "k"));
    expect(e.kind).toBe("not_found");
    expect(e.message).toContain(MSG.notFound);
  });

  it("connection refused and timeout → 'Hermes not reachable'; 429 keeps Retry-After", async () => {
    const down = await caught(getHealth({ baseUrl: BASE, fetch: fakeHermes({ down: true }).fetch }));
    expect(down.kind).toBe("unreachable");
    expect(down.message).toContain(MSG.unreachable);
    const slow = await caught(getHealth({ baseUrl: BASE, fetch: fakeHermes({ hang: true }).fetch, timeoutMs: 20 }));
    expect(slow.kind).toBe("timeout");
    expect(slow.message).toContain(MSG.unreachable);
    const capped = fakeHermes({ rateLimit: 1, retryAfter: "7" });
    const e = await caught(createRun({ baseUrl: BASE, key: capped.key, fetch: capped.fetch }, { input: "x" }, "k1"));
    expect(e).toMatchObject({ kind: "rate_limited", status: 429, retryAfter: 7 });
  });
});

describe("hermes client: runs", () => {
  it("createRun posts {input} only with a mandatory Idempotency-Key; an exact retry replays", async () => {
    const h = fakeHermes();
    const t = { baseUrl: BASE, key: h.key, fetch: h.fetch };
    await expect(createRun(t, { input: "x" }, "")).rejects.toThrow(/Idempotency-Key/);
    const a = await createRun(t, { input: "research X" }, "houston-key-1");
    expect(a).toEqual({ runId: "run_1", status: "started", replayed: false });
    expect(h.calls.at(-1)!.headers["idempotency-key"]).toBe("houston-key-1");
    expect(h.calls.at(-1)!.body).toEqual({ input: "research X" });
    const b = await createRun(t, { input: "research X" }, "houston-key-1");
    expect(b).toEqual({ runId: "run_1", status: "started", replayed: true });
    expect(h.runs.size).toBe(1);
    const c = await caught(createRun(t, { input: "something else" }, "houston-key-1"));
    expect(c).toMatchObject({ kind: "conflict", code: "idempotency_key_conflict" });
  });

  it("parses run status, output, usage, draining and the unknown-admission fields", () => {
    const r = parseRun(
      {
        run_id: "run_9",
        status: "unknown",
        output: [{ content: [{ type: "output_text", text: "Hello" }] }],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
        shutdown_requested_at: 1_800_000_000,
        admission_id: "adm_1",
        execution_generation: 3,
      },
      "x",
    );
    expect(r.output).toBe("Hello");
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
    expect(r.shutdownRequestedAt?.getTime()).toBe(1_800_000_000_000);
    expect(r.admission).toEqual({ admissionId: "adm_1", executionGeneration: 3 });
    expect(parseRun({ status: "failed", error: "boom" }, "y")).toMatchObject({ runId: "y", error: "boom", admission: null });
  });

  it("resolve-unknown posts the admission fields when known, an empty body otherwise", async () => {
    const h = fakeHermes();
    const t = { baseUrl: BASE, key: h.key, fetch: h.fetch };
    const { runId } = await createRun(t, { input: "x" }, "k");
    Object.assign(h.runs.get(runId)!, { status: "unknown", admission_id: "adm_7", execution_generation: 2 });
    expect(await resolveUnknown(t, runId, { admissionId: "adm_7", executionGeneration: 2 })).toEqual({ outcome: "interrupted" });
    expect(h.calls.at(-1)!.body).toEqual({ admission_id: "adm_7", execution_generation: 2 });
    const second = await createRun(t, { input: "y" }, "k2");
    h.runs.get(second.runId)!.status = "unknown";
    expect(await resolveUnknown(t, second.runId, null)).toEqual({ outcome: "interrupted" });
    expect(h.calls.at(-1)!.body).toEqual({});
  });

  it("every Hermes status maps; only completed/failed/cancelled/interrupted are terminal", () => {
    const cases: [string, string, boolean][] = [
      ["queued", "queued", false],
      ["started", "running", false],
      ["running", "running", false],
      ["completed", "completed", true],
      ["failed", "failed", true],
      ["cancelled", "cancelled", true],
      ["interrupted", "interrupted", true],
      ["unknown", "unknown", false],
      ["waiting_for_approval", "waiting", false],
      ["something-new", "running", false],
    ];
    for (const [hermes, houston, terminal] of cases) {
      expect(mapStatus(hermes)).toBe(houston);
      expect(isTerminal(mapStatus(hermes))).toBe(terminal);
    }
  });

  it("steer, approval and clarify post to the run's own route", async () => {
    const h = fakeHermes({ profileKeys: { "deeptech-outreach": OUTREACH_KEY } });
    const t = { baseUrl: BASE, key: OUTREACH_KEY, profile: "deeptech-outreach", fetch: h.fetch };
    const { runId } = await createRun(t, { input: "x" }, "k");
    expect(await steerRun(t, runId, "focus on Germany")).toEqual({ status: "accepted" });
    expect(h.calls.at(-1)).toMatchObject({ path: `/v1/runs/${runId}/steer`, profile: "deeptech-outreach", body: { input: "focus on Germany" } });
    await answerApproval(t, runId, { approved: true, approvalId: "ap1" });
    expect(h.calls.at(-1)!.body).toEqual({ approved: true, approval_id: "ap1" });
    await answerClarify(t, runId, "B2B only");
    expect(h.calls.at(-1)).toMatchObject({ path: `/v1/runs/${runId}/clarify`, body: { answer: "B2B only" } });
  });

  it("SSE: parses events (comments and keep-alives skipped) and streams them", async () => {
    expect(parseSse('event: a\ndata: {"x":1}\n\n: ping\n\ndata: plain\n\nevent: b\ndata: part')).toEqual({
      events: [
        { event: "a", data: { x: 1 } },
        { event: "message", data: "plain" },
      ],
      rest: "event: b\ndata: part",
    });
    const h = fakeHermes();
    const t = { baseUrl: BASE, key: h.key, fetch: h.fetch };
    const { runId } = await createRun(t, { input: "x" }, "k");
    const seen = [];
    for await (const e of runEvents(t, runId)) seen.push(e.event);
    expect(seen).toEqual(["run.progress", "run.completed"]);
  });

  it("createJob posts the cron body and returns the job id", async () => {
    const h = fakeHermes();
    const r = await createJob({ baseUrl: BASE, key: h.key, fetch: h.fetch }, { prompt: "digest", schedule: "every monday 9am" });
    expect(r.jobId).toBe("job_42");
    expect(h.calls.at(-1)!.path).toBe("/api/jobs");
  });
});

describe("availability (no roster)", () => {
  const keys = { "deeptech-outreach": OUTREACH_KEY, stale: "stale-key-0000000000000001", ghost: "ghost-key-0000000000000001" };
  const gateway = () =>
    fakeHermes({ profileKeys: { "deeptech-outreach": OUTREACH_KEY, stale: "the-real-key-00000000001" }, servedProfiles: ["deeptech-outreach", "stale"] });

  it("GET /health, then each agent's own capabilities check", async () => {
    const h = gateway();
    const r = await probeAgents({ baseUrl: BASE, apiKey: h.key, profileKeys: keys }, h.fetch);
    expect(r.gateway).toBe("up");
    expect(Object.fromEntries(r.checks.map((c) => [c.name, c.status]))).toEqual({
      default: "ok",
      "deeptech-outreach": "ok",
      ghost: "not_served",
      stale: "key_rejected",
    });
    expect(h.calls.some((c) => c.path === "/v1/profiles" || c.path === "/api/status")).toBe(false);
    const own = h.calls.find((c) => c.profile === "deeptech-outreach")!;
    expect(own.auth).toBe(`Bearer ${OUTREACH_KEY}`);
  });

  it("gateway down: every agent unreachable, one call only", async () => {
    const h = fakeHermes({ down: true });
    const r = await probeAgents({ baseUrl: BASE, apiKey: "k", profileKeys: keys }, h.fetch);
    expect(r.gateway).toBe("down");
    expect(r.checks.every((c) => c.status === "unreachable" && c.reason === MSG.unreachable)).toBe(true);
    expect(h.calls).toHaveLength(1);
  });
});

describe("connection test", () => {
  it("unreachable: says so and stops", async () => {
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: "k", profileKeys: {} }, fakeHermes({ down: true }).fetch);
    expect(t).toMatchObject({ reachable: false, auth: null, capabilitiesAvailable: false });
    expect(t.error).toContain(MSG.unreachable);
  });

  it("reachable without a default key: health only, named agents still checked", async () => {
    const h = fakeHermes({ profileKeys: { "deeptech-outreach": OUTREACH_KEY } });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: "", profileKeys: { "deeptech-outreach": OUTREACH_KEY } }, h.fetch);
    expect(t).toMatchObject({ reachable: true, health: "ok", auth: "no_key" });
    expect(t.profileChecks).toEqual([{ name: "deeptech-outreach", status: "ok", reason: null, description: null }]);
  });

  it("wrong default key: reachable, auth rejected", async () => {
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: "nope", profileKeys: {} }, fakeHermes().fetch);
    expect(t).toMatchObject({ reachable: true, auth: "rejected", capabilitiesAvailable: false });
  });

  it("lists feature flags, never asks for a roster", async () => {
    const h = fakeHermes({ features: { run_submission: true, run_stop: false } });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: {} }, h.fetch);
    expect(t.auth).toBe("ok");
    expect(t.features.map((f) => [f.name, f.on])).toEqual([
      ["run_stop", false],
      ["run_submission", true],
    ]);
    expect(t.roster).toBeNull();
    expect(h.calls.some((c) => c.path === "/v1/profiles")).toBe(false);
  });

  it("never includes a key in the result", async () => {
    const h = fakeHermes();
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: { a: "profile-secret-123456" } }, h.fetch);
    expect(JSON.stringify(t)).not.toContain(h.key);
    expect(JSON.stringify(t)).not.toContain("profile-secret");
  });
});
