// Agents service against a real Postgres and a fake Hermes (VITA-154). Runs only when
// AGENTS_TEST_DATABASE_URL is set (a throwaway database with the schema pushed), e.g.
//   AGENTS_TEST_DATABASE_URL=postgres://houston:houston@localhost:5433/houston_hermes_test pnpm test
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeHermes } from "./fake-hermes";
import "./team.db-cases"; // teams and assignees: same database, so they must not run in parallel
vi.mock("server-only", () => ({}));

const url = process.env.AGENTS_TEST_DATABASE_URL;

describe.skipIf(!url)("agents service (db)", () => {
  let svc: typeof import("./service");
  let cfg: typeof import("./config");
  let schema: typeof import("@/db/schema");
  let db: typeof import("@/db").db;
  let projects: typeof import("@/server/projects/service");
  let tools: typeof import("@/mcp/tools/agents").agentsTools;
  let projectId: number;
  const mcp = { actor: "claude_mcp" as const };
  const PROFILE_KEY = "sourcer-key-000000000000001";

  beforeAll(async () => {
    if (!process.env.ENCRYPTION_KEY) process.loadEnvFile(".env");
    process.env.DATABASE_URL = url;
    ({ db } = await import("@/db"));
    schema = await import("@/db/schema");
    svc = await import("./service");
    cfg = await import("./config");
    projects = await import("@/server/projects/service");
    tools = (await import("@/mcp/tools/agents")).agentsTools;
    svc.setSleep(async () => {});
    const { like } = await import("drizzle-orm");
    await db.delete(schema.agentRuns);
    await db.delete(schema.activity);
    await db.delete(schema.tasks);
    await db.delete(schema.projects);
    await db.delete(schema.settings).where(like(schema.settings.key, "hermes.%"));
    projectId = (await projects.createProject({ name: "Agent test" }, { actor: "user" })).id;
  });
  afterAll(async () => {
    svc.setHermesFetch(undefined);
    const g = globalThis as unknown as { __pg?: { end: () => Promise<void> } };
    await g.__pg?.end();
  });

  async function configure(h: ReturnType<typeof fakeHermes>, enabled = true) {
    svc.setHermesFetch(h.fetch);
    await cfg.saveBaseUrl("http://hermes.test:8642");
    await cfg.saveApiKey(h.key);
    await cfg.saveProfileKey("linkedin-sourcer", PROFILE_KEY);
    await cfg.saveEnabled(enabled);
  }

  beforeEach(() => svc.setHermesFetch(undefined));

  it("refuses to dispatch while Hermes is off", async () => {
    await configure(fakeHermes(), false);
    await expect(svc.dispatchAgent({ projectId, work: "x" }, mcp)).rejects.toThrow(/switched off/);
  });

  it("dispatch creates a task, returns at once with run id, status running and the profile", async () => {
    const h = fakeHermes({ profileKeys: { "linkedin-sourcer": PROFILE_KEY } });
    await configure(h);
    const t0 = Date.now();
    const r = await svc.dispatchAgent({ projectId, work: "Find 5 leads for the launch", profile: "linkedin-sourcer" }, mcp);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.run).toMatchObject({ status: "running", profile: "linkedin-sourcer", hermesRunId: "run_1", taskId: r.task.id });
    expect(r.run.idempotencyKey).toMatch(/^houston-/);
    const task = await projects.getTask(r.task.id);
    expect(task).toMatchObject({ projectId, status: "in_progress", title: "Find 5 leads for the launch" });
    // Hermes got the profile route, its key, a Houston-owned session and the writeback instructions.
    const call = h.calls.find((c) => c.method === "POST" && c.path === "/v1/runs")!;
    expect(call.profile).toBe("linkedin-sourcer");
    expect(call.auth).toBe(`Bearer ${PROFILE_KEY}`);
    const body = call.body as { input: string; session_id: string };
    expect(body.session_id).toMatch(new RegExp(`^houston-p${projectId}-`));
    expect(body.input).toContain(`get_project(${projectId})`);
    expect(body.input).toContain(`update_task(${r.task.id})`);
  });

  it("fails closed for a profile without its own key (nothing created)", async () => {
    await configure(fakeHermes());
    const before = (await db.select().from(schema.agentRuns)).length;
    await expect(svc.dispatchAgent({ projectId, work: "x", profile: "pr-reviewer" }, mcp)).rejects.toThrow(/no API key for profile "pr-reviewer"/);
    expect((await db.select().from(schema.agentRuns)).length).toBe(before);
  });

  it("a short 429 is retried inside the dispatch budget", async () => {
    const h = fakeHermes({ rateLimit: 1 });
    await configure(h);
    const r = await svc.dispatchAgent({ projectId, work: "Quick research" }, mcp);
    expect(r.run.status).toBe("running");
    expect(r.run.attempts).toBe(2);
  });

  it("a long 429 queues the run (no hard failure); the worker retries with the same Idempotency-Key", async () => {
    const h = fakeHermes({ rateLimit: 10, retryAfter: "30" });
    await configure(h);
    const r = await svc.dispatchAgent({ projectId, work: "Big research" }, mcp);
    expect(r.run.status).toBe("queued");
    expect(r.run.hermesRunId).toBeNull();
    expect(r.message).toMatch(/Queued: Hermes is at its concurrent-run limit/);
    expect(r.run.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 25_000);

    // Not due yet: nothing happens.
    expect((await svc.processRuns(new Date())).dispatched).toBe(0);
    // Slot frees up; backoff elapsed.
    h.runs.clear();
    const free = fakeHermes();
    Object.assign(free, {});
    svc.setHermesFetch(free.fetch);
    const res = await svc.processRuns(new Date(Date.now() + 60_000));
    expect(res.dispatched).toBe(1);
    const row = await svc.getRunRow(r.run.id);
    expect(row.status).toBe("running");
    const keys = [...h.calls, ...free.calls].filter((c) => c.method === "POST" && c.path === "/v1/runs").map((c) => c.headers["idempotency-key"]);
    expect(new Set(keys)).toEqual(new Set([r.run.idempotencyKey]));
  });

  it("refresh settles completed runs with output and usage, and logs activity", async () => {
    const h = fakeHermes();
    await configure(h);
    const r = await svc.dispatchAgent({ projectId, work: "Summarize" }, mcp);
    Object.assign(h.runs.get(r.run.hermesRunId!)!, { status: "completed", output: "Done: 3 findings", usage: { input_tokens: 5, output_tokens: 7, total_tokens: 12 } });
    const row = await svc.agentStatus(r.run.id);
    expect(row).toMatchObject({ status: "completed", output: "Done: 3 findings", usage: { inputTokens: 5, outputTokens: 7, totalTokens: 12 } });
    expect(row.finishedAt).toBeInstanceOf(Date);
    const acts = await db.select().from(schema.activity);
    expect(acts.some((a) => a.text.includes(`run #${r.run.id} completed`))).toBe(true);
    // agent_status also accepts the Hermes run id.
    expect((await svc.agentStatus(r.run.hermesRunId!)).id).toBe(r.run.id);
  });

  it("unknown with admission info is resolved to interrupted; without it stays unknown and visible", async () => {
    const h = fakeHermes();
    await configure(h);
    const a = await svc.dispatchAgent({ projectId, work: "A" }, mcp);
    Object.assign(h.runs.get(a.run.hermesRunId!)!, { status: "unknown", admission_id: "adm_1", execution_generation: 4 });
    const ra = await svc.agentStatus(a.run.id);
    expect(ra.status).toBe("interrupted");
    expect(h.calls.at(-1)).toMatchObject({ path: `/v1/runs/${a.run.hermesRunId}/resolve-unknown`, body: { admission_id: "adm_1", execution_generation: 4 } });

    const b = await svc.dispatchAgent({ projectId, work: "B" }, mcp);
    h.runs.get(b.run.hermesRunId!)!.status = "unknown";
    const rb = await svc.agentStatus(b.run.id);
    expect(rb.status).toBe("unknown");
    expect(rb.error).toMatch(/restarted mid-turn/);
  });

  it("draining gateway is surfaced as a soft failure signal", async () => {
    const h = fakeHermes();
    await configure(h);
    const r = await svc.dispatchAgent({ projectId, work: "C" }, mcp);
    h.runs.get(r.run.hermesRunId!)!.shutdown_requested_at = Math.floor(Date.now() / 1000);
    const row = await svc.agentStatus(r.run.id);
    expect(row.status).toBe("running");
    expect(row.shutdownRequestedAt).toBeInstanceOf(Date);
    expect(svc.runView(row).draining).toBe(true);
  });

  it("stop: running → stopping → cancelled; queued → cancelled locally", async () => {
    const h = fakeHermes();
    await configure(h);
    const r = await svc.dispatchAgent({ projectId, work: "Long job" }, mcp);
    const s = await svc.stopAgent(r.run.id, mcp);
    expect(s.run.status).toBe("stopping");
    expect((await svc.agentStatus(r.run.id)).status).toBe("cancelled");

    svc.setHermesFetch(fakeHermes({ rateLimit: 99 }).fetch);
    const q = await svc.dispatchAgent({ projectId, work: "Waiting job" }, mcp);
    expect(q.run.status).toBe("queued");
    const sq = await svc.stopAgent(q.run.id, mcp);
    expect(sq.run.status).toBe("cancelled");
    expect(sq.run.nextAttemptAt).toBeNull();
  });

  it("list_agents returns roster ∩ served ∩ keyed; the rest with reasons", async () => {
    const h = fakeHermes({
      features: { profile_roster: true },
      profiles: { profiles: [{ name: "default" }, { name: "linkedin-sourcer", description: "Finds leads" }, { name: "inbox-triage" }, { name: "pr-reviewer" }] },
      status: { gateway_shared_with: ["linkedin-sourcer", "inbox-triage", "pr-reviewer"], parked_profiles: ["inbox-triage"] },
    });
    await configure(h);
    const r = await svc.listAgents();
    expect(r.agents.map((a) => a.name)).toEqual(["default", "linkedin-sourcer"]);
    expect(r.unavailable).toEqual([
      { name: "inbox-triage", description: null, kind: "parked", reason: expect.stringMatching(/parked/) },
      { name: "pr-reviewer", description: null, kind: "no_key", reason: expect.stringMatching(/no API key/) },
    ]);
  });

  it("list_agents without a roster: default plus each keyed profile, checked directly", async () => {
    // Old gateway: no /v1/capabilities anywhere, so the profile is checked via /p/<name>/health.
    await configure(fakeHermes({ missing: ["/v1/capabilities"], servedProfiles: ["linkedin-sourcer"] }));
    const r = await svc.listAgents();
    expect(r.agents.map((a) => a.name)).toEqual(["default", "linkedin-sourcer"]);
    expect(r.unavailable).toEqual([]);
    expect(r.note).toMatch(/no profile roster/);
  });

  it("MCP tools: stop_agent is destructive, results carry links and never keys", async () => {
    const h = fakeHermes({ profileKeys: { "linkedin-sourcer": PROFILE_KEY } });
    await configure(h);
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.stop_agent.destructive).toBe(true);
    const d = await byName.dispatch_agent.handler({ project: "Agent test", task: "Voice research", profile: "linkedin-sourcer" });
    const data = d.data as { run_id: number; status: string; idempotency_key: string };
    expect(data.status).toBe("running");
    expect(data.idempotency_key).toMatch(/^houston-/);
    expect(d.link).toMatch(new RegExp(`^/projects/${projectId}\\?task=`));
    const text = JSON.stringify([d, await byName.agent_status.handler({ run_id: data.run_id }), await byName.list_agents.handler({})]);
    expect(text).not.toContain(h.key);
    expect(text).not.toContain(PROFILE_KEY);
    const off = await byName.dispatch_agent.handler({ project: projectId, task: "x", profile: "nobody" });
    expect(off.error).toMatch(/no API key for profile "nobody"/);
  });

  it("schedule_agent posts a cron job in the user's time zone", async () => {
    const h = fakeHermes();
    await configure(h);
    const r = await svc.scheduleAgent({ projectId, work: "Daily digest", schedule: "weekdays at 9am" }, mcp);
    expect(r.jobId).toBe("job_42");
    const body = h.calls.at(-1)!.body as { schedule: string; prompt: string; timezone: string };
    expect(body.schedule).toBe("weekdays at 9am");
    expect(body.prompt).toContain(`get_project(${projectId})`);
    expect(body.timezone).toBeTruthy();
  });
});
