// Hermes HTTP client and connection test against a fake Hermes (VITA-154). No network, no DB.
import { describe, expect, it } from "vitest";
import { runConnectionTest } from "./connection";
import { fakeHermes } from "./fake-hermes";
import {
  HermesError,
  createJob,
  createRun,
  getCapabilities,
  getGatewayStatus,
  getHealth,
  getProfiles,
  getRun,
  mapStatus,
  normalizeBaseUrl,
  parseRun,
  resolveUnknown,
  routePath,
  stopRun,
} from "./hermes";

const BASE = "http://hermes.test:8642";

async function caught(p: Promise<unknown>): Promise<HermesError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HermesError) return e;
    throw e;
  }
  throw new Error("expected a HermesError");
}

describe("hermes client", () => {
  it("normalizes base URLs", () => {
    expect(normalizeBaseUrl("")).toBe("http://127.0.0.1:8642");
    expect(normalizeBaseUrl(" 127.0.0.1:8642/ ")).toBe("http://127.0.0.1:8642");
    expect(normalizeBaseUrl("https://hermes.example.com/gw//")).toBe("https://hermes.example.com/gw");
    expect(() => normalizeBaseUrl("ftp://x")).toThrow();
  });

  it("prefixes named profiles and rejects odd names", () => {
    expect(routePath("/v1/runs", null)).toBe("/v1/runs");
    expect(routePath("/v1/runs", "default")).toBe("/v1/runs");
    expect(routePath("/v1/runs", "linkedin-sourcer")).toBe("/p/linkedin-sourcer/v1/runs");
    expect(() => routePath("/v1/runs", "../etc")).toThrow(HermesError);
  });

  it("health needs no auth; capabilities sends the bearer key", async () => {
    const h = fakeHermes();
    expect(await getHealth({ baseUrl: BASE, fetch: h.fetch })).toEqual({ status: "ok" });
    expect(h.calls[0].auth).toBeNull();
    const caps = await getCapabilities({ baseUrl: BASE, key: h.key, fetch: h.fetch });
    expect(caps.platform).toBe("hermes-agent");
    expect(caps.features.run_submission).toBe(true);
    expect(h.calls[1].auth).toBe(`Bearer ${h.key}`);
  });

  it("maps 401 to auth without leaking the key", async () => {
    const h = fakeHermes();
    const e = await caught(getCapabilities({ baseUrl: BASE, key: "wrong-key-SECRET-VALUE", fetch: h.fetch }));
    expect(e.kind).toBe("auth");
    expect(e.message).not.toContain("SECRET-VALUE");
    const p = await caught(getRun({ baseUrl: BASE, key: h.key, profile: "sourcer", fetch: h.fetch }, "run_1"));
    expect(p.kind).toBe("auth");
    expect(p.message).toMatch(/own API_SERVER_KEY/);
  });

  it("maps network errors, timeouts, 404 and 429 (with Retry-After)", async () => {
    expect((await caught(getHealth({ baseUrl: BASE, fetch: fakeHermes({ down: true }).fetch }))).kind).toBe("unreachable");
    expect((await caught(getHealth({ baseUrl: BASE, fetch: fakeHermes({ hang: true }).fetch, timeoutMs: 20 }))).kind).toBe("timeout");
    const old = fakeHermes({ missing: ["/v1/profiles"] });
    expect((await caught(getProfiles({ baseUrl: BASE, key: old.key, fetch: old.fetch }))).kind).toBe("not_found");
    const capped = fakeHermes({ rateLimit: 1, retryAfter: "7" });
    const e = await caught(createRun({ baseUrl: BASE, key: capped.key, fetch: capped.fetch }, { input: "x", session_id: "s" }, "k1"));
    expect(e.kind).toBe("rate_limited");
    expect(e.status).toBe(429);
    expect(e.retryAfter).toBe(7);
  });

  it("createRun sends Idempotency-Key; an exact retry replays the same run_id; another payload conflicts", async () => {
    const h = fakeHermes();
    const t = { baseUrl: BASE, key: h.key, fetch: h.fetch };
    const a = await createRun(t, { input: "research X", session_id: "houston-p1-a" }, "houston-key-1");
    expect(a).toEqual({ runId: "run_1", status: "started", replayed: false });
    expect(h.calls.at(-1)!.headers["idempotency-key"]).toBe("houston-key-1");
    const b = await createRun(t, { input: "research X", session_id: "houston-p1-a" }, "houston-key-1");
    expect(b).toEqual({ runId: "run_1", status: "started", replayed: true });
    const c = await caught(createRun(t, { input: "something else", session_id: "houston-p1-a" }, "houston-key-1"));
    expect(c.kind).toBe("conflict");
    expect(c.code).toBe("idempotency_key_conflict");
  });

  it("runs on a named profile use the /p/ prefix and that profile's key", async () => {
    const h = fakeHermes({ profileKeys: { sourcer: "sourcer-key-0000000000001" } });
    const t = { baseUrl: BASE, key: "sourcer-key-0000000000001", profile: "sourcer", fetch: h.fetch };
    const r = await createRun(t, { input: "find leads", session_id: "s" }, "k");
    expect(h.calls.at(-1)!.profile).toBe("sourcer");
    expect((await getRun(t, r.runId)).status).toBe("running");
    expect(await stopRun(t, r.runId)).toEqual({ status: "stopping" });
    expect((await getRun(t, r.runId)).status).toBe("cancelled");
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

  it("resolve-unknown posts exactly admission_id and execution_generation", async () => {
    const h = fakeHermes();
    const t = { baseUrl: BASE, key: h.key, fetch: h.fetch };
    const { runId } = await createRun(t, { input: "x", session_id: "s" }, "k");
    Object.assign(h.runs.get(runId)!, { status: "unknown", admission_id: "adm_7", execution_generation: 2 });
    expect(await resolveUnknown(t, runId, { admissionId: "adm_7", executionGeneration: 2 })).toEqual({ outcome: "interrupted" });
    expect(h.calls.at(-1)!.body).toEqual({ admission_id: "adm_7", execution_generation: 2 });
  });

  it("maps Hermes statuses; unknown stays non-terminal", () => {
    expect(mapStatus("started")).toBe("running");
    expect(mapStatus("waiting_for_approval")).toBe("waiting");
    expect(mapStatus("interrupted")).toBe("interrupted");
    expect(mapStatus("unknown")).toBe("unknown");
    expect(mapStatus("something-new")).toBe("running");
  });

  it("reads served / parked profiles from /api/status at top level or under gateway", async () => {
    const a = fakeHermes({ status: { gateway_shared_with: ["a", { name: "b" }], parked_profiles: ["c"] } });
    expect(await getGatewayStatus({ baseUrl: BASE, key: a.key, fetch: a.fetch })).toEqual({ served: ["a", "b"], parked: ["c"] });
    const b = fakeHermes({ status: { gateway: { gateway_shared_with: ["x"] } } });
    expect(await getGatewayStatus({ baseUrl: BASE, key: b.key, fetch: b.fetch })).toEqual({ served: ["x"], parked: [] });
    const c = fakeHermes({ status: { uptime: 3 } });
    expect((await getGatewayStatus({ baseUrl: BASE, key: c.key, fetch: c.fetch })).served).toBeNull();
  });

  it("createJob posts the cron body and returns the job id", async () => {
    const h = fakeHermes();
    const r = await createJob({ baseUrl: BASE, key: h.key, fetch: h.fetch }, { prompt: "digest", schedule: "every monday 9am" });
    expect(r.jobId).toBe("job_42");
    expect(h.calls.at(-1)!.path).toBe("/api/jobs");
  });
});

describe("connection test", () => {
  const roster = {
    profiles: [{ name: "default" }, { name: "linkedin-sourcer", description: "Finds leads. Does not send outreach." }, { name: "inbox-triage" }, { name: "pr-reviewer" }],
  };

  it("unreachable: says so and stops", async () => {
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: "k", profileKeys: {} }, fakeHermes({ down: true }).fetch);
    expect(t).toMatchObject({ reachable: false, auth: null, capabilitiesAvailable: false });
    expect(t.error).toMatch(/not reachable/);
  });

  it("timeout counts as unreachable", async () => {
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: "k", profileKeys: {} }, fakeHermes({ hang: true }).fetch);
    expect(t.reachable).toBe(false);
  }, 10_000);

  it("reachable without a key: health only", async () => {
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: "", profileKeys: {} }, fakeHermes().fetch);
    expect(t).toMatchObject({ reachable: true, health: "ok", auth: "no_key" });
  });

  it("wrong key: reachable, auth rejected", async () => {
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: "nope", profileKeys: {} }, fakeHermes().fetch);
    expect(t).toMatchObject({ reachable: true, auth: "rejected", capabilitiesAvailable: false });
  });

  it("old gateway (no /health, no /v1/capabilities) degrades instead of failing", async () => {
    const h = fakeHermes({ missing: ["/health", "/v1/capabilities"] });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: {} }, h.fetch);
    expect(t.reachable).toBe(true);
    expect(t.capabilitiesAvailable).toBe(false);
    expect(t.error).toMatch(/no \/v1\/capabilities/);
  });

  it("lists feature flags; no roster without features.profile_roster", async () => {
    const h = fakeHermes({ features: { run_submission: true, run_stop: false, session_resume: { enabled: true } } });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: {} }, h.fetch);
    expect(t.auth).toBe("ok");
    expect(t.features.map((f) => [f.name, f.on])).toEqual([
      ["run_stop", false],
      ["run_submission", true],
      ["session_resume", true],
    ]);
    expect(t.roster).toBeNull();
    expect(t.rosterNote).toMatch(/profile_roster/);
    expect(h.calls.some((c) => c.path === "/v1/profiles")).toBe(false);
  });

  it("roster ∩ live: parked and unserved profiles are marked, keys noted", async () => {
    const h = fakeHermes({
      features: { profile_roster: true },
      profiles: roster,
      status: { gateway_shared_with: ["linkedin-sourcer", "inbox-triage"], parked_profiles: ["inbox-triage"] },
    });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: { "linkedin-sourcer": "k2" } }, h.fetch);
    expect(t.roster).toEqual([
      { name: "default", description: null, served: true, hasKey: true },
      { name: "linkedin-sourcer", description: "Finds leads. Does not send outreach.", served: true, hasKey: true },
      { name: "inbox-triage", description: null, served: false, hasKey: false },
      { name: "pr-reviewer", description: null, served: false, hasKey: false },
    ]);
  });

  it("roster without /api/status: liveness unverified, not assumed", async () => {
    const h = fakeHermes({ features: { profile_roster: true }, profiles: roster, missing: ["/api/status"] });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: {} }, h.fetch);
    expect(t.roster!.every((p) => p.served === null)).toBe(true);
    expect(t.rosterNote).toMatch(/unverified/);
  });

  it("flag on but /v1/profiles missing: graceful note", async () => {
    const h = fakeHermes({ features: { profile_roster: true }, missing: ["/v1/profiles"] });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: {} }, h.fetch);
    expect(t.roster).toBeNull();
    expect(t.rosterNote).toMatch(/unavailable/);
    expect(t.auth).toBe("ok");
  });

  it("never includes the key in the result", async () => {
    const h = fakeHermes();
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: { a: "profile-secret-123456" } }, h.fetch);
    expect(JSON.stringify(t)).not.toContain(h.key);
    expect(JSON.stringify(t)).not.toContain("profile-secret");
  });
});
