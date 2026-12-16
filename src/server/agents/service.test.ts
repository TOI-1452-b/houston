// Agents service against a real Postgres and a fake Hermes (VITA-154, dispatch v2): routing, the team
// gate on dispatch, idempotency, queue-and-retry while Hermes is down, error mapping, the worker
// (all statuses incl. unknown → resolve-unknown), completion (notify + result fallback) and the stale
// notice. Runs only when AGENTS_TEST_DATABASE_URL is set (a throwaway database with the schema pushed):
//   AGENTS_TEST_DATABASE_URL=postgres://houston:houston@localhost:5433/houston_dispatch_test pnpm test
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { fakeHermes } from "./fake-hermes";
import { TEST_KEYS, gateway, settleAll } from "./db-fixtures";
import "./team.db-cases"; // teams, assignment, PM, scope: same database, so they must not run in parallel
vi.mock("server-only", () => ({}));
// Never send anything: the notification service is a spy.
vi.mock("@/server/notify", () => ({
  notify: vi.fn(async () => ({ queued: [{ channel: "mail", id: 1 }] })),
  processQueue: vi.fn(async () => {}),
}));

const url = process.env.AGENTS_TEST_DATABASE_URL;

describe.skipIf(!url)("agents service (db)", () => {
  let svc: typeof import("./service");
  let cfg: typeof import("./config");
  let schema: typeof import("@/db/schema");
  let db: typeof import("@/db").db;
  let projects: typeof import("@/server/projects/service");
  let notify: ReturnType<typeof vi.fn>;
  let MSG: typeof import("./hermes").MSG;
  let project: { id: number; name: string };
  const user = { actor: "user" as const };

  beforeAll(async () => {
    if (!process.env.ENCRYPTION_KEY) process.loadEnvFile(".env");
    process.env.DATABASE_URL = url;
    ({ db } = await import("@/db"));
    schema = await import("@/db/schema");
    svc = await import("./service");
    cfg = await import("./config");
    projects = await import("@/server/projects/service");
    MSG = (await import("./hermes")).MSG;
    notify = (await import("@/server/notify")).notify as unknown as ReturnType<typeof vi.fn>;
    svc.setSleep(async () => {});
    (await import("./connection")).setProbeTimeout(200);
    await wipe();
    const p = await projects.createProject({ name: "Deeptech launch" }, user);
    project = { id: p.id, name: p.name };
    for (const profile of ["default", "researcher", "ghost", "stale"])
      await db.insert(schema.projectAgents).values({ projectId: project.id, profile });
  });
  afterAll(async () => {
    svc.setHermesFetch(undefined);
    const g = globalThis as unknown as { __pg?: { end: () => Promise<void> } };
    await g.__pg?.end();
  });

  async function wipe() {
    const { like } = await import("drizzle-orm");
    await db.delete(schema.agentRuns);
    await db.delete(schema.taskAgentAssignees);
    await db.delete(schema.projectAgents);
    await db.delete(schema.agentMcpTokens);
    await db.delete(schema.activity);
    await db.delete(schema.tasks);
    await db.delete(schema.milestones);
    await db.delete(schema.projects);
    await db.delete(schema.settings).where(like(schema.settings.key, "hermes.%"));
  }

  async function configure(h: ReturnType<typeof fakeHermes>, enabled = true) {
    svc.setHermesFetch(h.fetch);
    await cfg.saveBaseUrl("http://hermes.test:8642");
    await cfg.saveApiKey(h.key);
    for (const [p, k] of Object.entries(TEST_KEYS)) await cfg.saveProfileKey(p, k);
    await cfg.saveEnabled(enabled);
    return h;
  }
  const runCount = async () => (await db.select().from(schema.agentRuns)).length;

  beforeEach(async () => {
    svc.setHermesFetch(undefined);
    await settleAll(db, schema);
    notify.mockClear();
  });

  it("refuses to dispatch while Hermes is off", async () => {
    await configure(gateway(), false);
    await expect(svc.dispatchAgent({ projectId: project.id, work: "x", profile: "researcher" }, user)).rejects.toThrow(/switched off/);
  });

  it("team gate: an agent not on the project's team is rejected before anything is created", async () => {
    const h = await configure(gateway());
    const before = await runCount();
    await expect(svc.dispatchAgent({ projectId: project.id, work: "Write the launch post", profile: "writer" }, user)).rejects.toThrow(
      /not on the team of project "Deeptech launch".*Team: default, researcher, ghost, stale/,
    );
    expect(await runCount()).toBe(before);
    expect(h.calls).toHaveLength(0);
  });

  it("dispatch returns at once with the run id; /p/<name>/ with that agent's own key; body is {input} with the project name and ids", async () => {
    const h = await configure(gateway());
    const t0 = Date.now();
    const r = await svc.dispatchAgent({ projectId: project.id, work: "Find 5 leads for the launch", profile: "researcher" }, user);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.run).toMatchObject({ status: "running", profile: "researcher", hermesRunId: "run_1", taskId: r.task.id, trigger: "manual", triggeredBy: "user" });
    const call = h.calls.find((c) => c.method === "POST" && c.path === "/v1/runs")!;
    expect(call).toMatchObject({ profile: "researcher", auth: `Bearer ${TEST_KEYS.researcher}` });
    expect(Object.keys(call.body as object)).toEqual(["input"]);
    const input = (call.body as { input: string }).input;
    expect(input).toContain("Project: Deeptech launch");
    expect(input).toContain(`project #${project.id}`);
    expect(input).toContain(`task #${r.task.id}`);
    expect(call.headers["idempotency-key"]).toBe(r.run.idempotencyKey);
    // Nothing polled the run.
    expect(h.calls.filter((c) => c.method === "GET")).toHaveLength(0);
  });

  it("the default agent runs unprefixed with the default key", async () => {
    const h = await configure(gateway());
    await svc.dispatchAgent({ projectId: project.id, work: "Summarise the week", profile: "default" }, user);
    expect(h.calls.at(-1)).toMatchObject({ path: "/v1/runs", profile: null, auth: `Bearer ${h.key}` });
  });

  it("401 and 404 fail visibly with the ticket's messages", async () => {
    await configure(gateway());
    const a = await svc.dispatchAgent({ projectId: project.id, work: "x", profile: "stale" }, user);
    expect(a.run.status).toBe("failed");
    expect(a.run.error).toContain(MSG.auth);
    expect(a.message).toContain(MSG.auth);
    const b = await svc.dispatchAgent({ projectId: project.id, work: "y", profile: "ghost" }, user);
    expect(b.run.status).toBe("failed");
    expect(b.run.error).toContain(MSG.notFound);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/Agent stale failed/) }));
  });

  it("Hermes down: queued with 'Hermes not reachable', retried with the SAME Idempotency-Key, then started once", async () => {
    const down = await configure(gateway({ down: true }));
    const r = await svc.dispatchAgent({ projectId: project.id, work: "Draft the deck", profile: "researcher" }, user);
    expect(r.run).toMatchObject({ status: "queued", hermesRunId: null, attempts: 1 });
    expect(r.message).toMatch(/Queued: Hermes not reachable/);
    expect(down.calls).toHaveLength(1);
    // Still down: stays queued, attempts grow, backoff pushes the next try out.
    await db.update(schema.agentRuns).set({ nextAttemptAt: new Date(0) }).where((await import("drizzle-orm")).eq(schema.agentRuns.id, r.run.id));
    await svc.processRuns();
    const again = await svc.getRunRow(r.run.id);
    expect(again).toMatchObject({ status: "queued", attempts: 2 });
    expect(again.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
    // Back up.
    const up = gateway();
    svc.setHermesFetch(up.fetch);
    await db.update(schema.agentRuns).set({ nextAttemptAt: new Date(0) }).where((await import("drizzle-orm")).eq(schema.agentRuns.id, r.run.id));
    await svc.processRuns();
    const started = await svc.getRunRow(r.run.id);
    expect(started).toMatchObject({ status: "running", hermesRunId: "run_1" });
    expect(down.calls.concat(up.calls).filter((c) => c.method === "POST").map((c) => c.headers["idempotency-key"])).toEqual(
      Array(3).fill(r.run.idempotencyKey),
    );
    expect(up.runs.size).toBe(1);
  });

  it("gives up after the last retry and fails visibly (status, notification)", async () => {
    await configure(gateway({ down: true }));
    const r = await svc.dispatchAgent({ projectId: project.id, work: "Doomed", profile: "researcher" }, user);
    const { eq } = await import("drizzle-orm");
    await db.update(schema.agentRuns).set({ attempts: svc.MAX_ATTEMPTS - 1, nextAttemptAt: new Date(0) }).where(eq(schema.agentRuns.id, r.run.id));
    await svc.processRuns();
    const row = await svc.getRunRow(r.run.id);
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/Gave up after 12 attempts.*Hermes not reachable/);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ key: `agent_run:${row.id}:failed` }));
  });

  it("429 queues and the worker starts it later; replays never make a second run", async () => {
    const h = await configure(gateway({ rateLimit: 5 }));
    const r = await svc.dispatchAgent({ projectId: project.id, work: "Busy gateway", profile: "researcher" }, user);
    expect(r.run.status).toBe("queued");
    expect(r.run.error).toMatch(/free run slot/);
    const { eq } = await import("drizzle-orm");
    for (let i = 0; i < 4; i++) {
      await db.update(schema.agentRuns).set({ nextAttemptAt: new Date(0) }).where(eq(schema.agentRuns.id, r.run.id));
      await svc.processRuns();
    }
    expect((await svc.getRunRow(r.run.id)).status).toBe("running");
    expect(h.runs.size).toBe(1);
  });

  async function started(h: ReturnType<typeof fakeHermes>, work: string, profile = "researcher") {
    const r = await svc.dispatchAgent({ projectId: project.id, work, profile }, user);
    return { r, hermes: h.runs.get(r.run.hermesRunId!)! };
  }

  it("worker: completed stores the output, notifies once, appends the result when the agent didn't write it", async () => {
    const h = await configure(gateway());
    const { r, hermes } = await started(h, "Research competitors");
    Object.assign(hermes, { status: "completed", output: "Three competitors: A, B, C.", usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 } });
    await svc.processRuns();
    await svc.processRuns();
    const row = await svc.getRunRow(r.run.id);
    expect(row).toMatchObject({ status: "completed", output: "Three competitors: A, B, C.", usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } });
    expect(row.notifiedAt).not.toBeNull();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/^Agent researcher finished: Research competitors/), body: "Three competitors: A, B, C." }));
    const { and, eq } = await import("drizzle-orm");
    const result = await db.select().from(schema.activity).where(and(eq(schema.activity.taskId, r.task.id), eq(schema.activity.field, "agent_result")));
    expect(result).toHaveLength(1);
    expect(result[0].text).toContain("Three competitors: A, B, C.");
  });

  it("worker: no fallback entry when the agent updated the task itself through MCP", async () => {
    const h = await configure(gateway());
    const { r, hermes } = await started(h, "Write the summary");
    await projects.updateTask(r.task.id, { description: "Summary written by the agent." }, { actor: "claude_mcp" });
    Object.assign(hermes, { status: "completed", output: "Done, see the task." });
    await svc.processRuns();
    const { and, eq } = await import("drizzle-orm");
    const result = await db.select().from(schema.activity).where(and(eq(schema.activity.taskId, r.task.id), eq(schema.activity.field, "agent_result")));
    expect(result).toHaveLength(0);
    expect((await svc.getRunRow(r.run.id)).resultRecordedAt).not.toBeNull();
  });

  it("worker: failed, interrupted and cancelled settle; cancelled doesn't notify", async () => {
    const h = await configure(gateway());
    const a = await started(h, "will fail");
    const b = await started(h, "will be interrupted");
    const c = await started(h, "will be cancelled");
    Object.assign(a.hermes, { status: "failed", error: "tool crashed" });
    Object.assign(b.hermes, { status: "interrupted" });
    Object.assign(c.hermes, { status: "cancelled" });
    await svc.processRuns();
    expect((await svc.getRunRow(a.r.run.id))).toMatchObject({ status: "failed", error: "tool crashed" });
    expect((await svc.getRunRow(b.r.run.id)).status).toBe("interrupted");
    expect((await svc.getRunRow(c.r.run.id)).status).toBe("cancelled");
    const titles = notify.mock.calls.map((x) => (x[0] as { title: string }).title);
    expect(titles).toEqual(expect.arrayContaining([expect.stringMatching(/failed: will fail/), expect.stringMatching(/was interrupted: will be interrupted/)]));
    expect(titles.some((t) => /cancelled/.test(t))).toBe(false);
  });

  it("unknown: the worker calls resolve-unknown on the agent's own route and settles it interrupted", async () => {
    const h = await configure(gateway());
    const { r, hermes } = await started(h, "lost in a restart");
    Object.assign(hermes, { status: "unknown", admission_id: "adm_1", execution_generation: 4 });
    await svc.processRuns();
    const call = h.calls.find((c) => c.path.endsWith("/resolve-unknown"))!;
    expect(call).toMatchObject({ profile: "researcher", auth: `Bearer ${TEST_KEYS.researcher}`, body: { admission_id: "adm_1", execution_generation: 4 } });
    const row = await svc.getRunRow(r.run.id);
    expect(row.status).toBe("interrupted");
    expect(row.error).toMatch(/Hermes lost this run/);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ key: `agent_run:${row.id}:interrupted` }));
  });

  it("unknown that Hermes can't resolve: shown as unknown (never running), settled by Houston after the grace period", async () => {
    const h = await configure(gateway({ resolveFails: true }));
    const { r, hermes } = await started(h, "stuck unknown");
    hermes.status = "unknown";
    await svc.processRuns();
    let row = await svc.getRunRow(r.run.id);
    expect(row.status).toBe("unknown");
    expect(row.unknownSince).not.toBeNull();
    expect(row.error).toMatch(/resolving it/);
    await svc.processRuns(new Date(Date.now() + svc.UNKNOWN_GRACE_MS + 60_000));
    row = await svc.getRunRow(r.run.id);
    expect(row.status).toBe("interrupted");
    expect(row.error).toMatch(/Houston marked it interrupted/);
  });

  it("a run Hermes no longer knows (404) fails instead of hanging", async () => {
    const h = await configure(gateway());
    const { r } = await started(h, "forgotten");
    h.runs.clear();
    await svc.processRuns();
    expect((await svc.getRunRow(r.run.id))).toMatchObject({ status: "failed", error: expect.stringMatching(/no longer knows this run/) });
  });

  it("stop_agent: POST …/stop on the agent's route, the worker settles it cancelled; a queued run is cancelled locally", async () => {
    const h = await configure(gateway());
    const { r } = await started(h, "to stop");
    const s = await svc.stopAgent(r.run.id, user);
    expect(s.run.status).toBe("stopping");
    expect(h.calls.at(-1)).toMatchObject({ path: `/v1/runs/${r.run.hermesRunId}/stop`, profile: "researcher" });
    await svc.processRuns();
    expect((await svc.getRunRow(r.run.id)).status).toBe("cancelled");

    svc.setHermesFetch(gateway({ down: true }).fetch);
    const q = await svc.dispatchAgent({ projectId: project.id, work: "never starts", profile: "researcher" }, user);
    expect(q.run.status).toBe("queued");
    expect((await svc.stopAgent(q.run.id, user)).run.status).toBe("cancelled");
  });

  it("stale threshold: notifies once, never stops the run", async () => {
    const h = await configure(gateway());
    await cfg.saveStaleMinutes(30);
    const { r } = await started(h, "long research");
    const { eq } = await import("drizzle-orm");
    await db.update(schema.agentRuns).set({ startedAt: new Date(Date.now() - 31 * 60_000) }).where(eq(schema.agentRuns.id, r.run.id));
    const res = await svc.processRuns();
    await svc.processRuns();
    expect(res.stale).toBe(1);
    const stale = notify.mock.calls.filter((x) => (x[0] as { key: string }).key === `agent_run:${r.run.id}:stale`);
    expect(stale).toHaveLength(1);
    expect((stale[0][0] as { title: string }).title).toMatch(/still running after 30 min/);
    expect((await svc.getRunRow(r.run.id)).status).toBe("running");
    expect(h.calls.some((c) => c.path.endsWith("/stop"))).toBe(false);
    await cfg.saveStaleMinutes(null);
  });

  it("env overrides: HERMES_KEY_<AGENT> adds an agent, Settings wins for the same name, keys stay masked", async () => {
    process.env.HERMES_KEY_ENV_BOT = "envbot-key-000000000000001";
    process.env.HERMES_KEY_RESEARCHER = "env-researcher-key-000000001";
    try {
      const c = await cfg.getHermesConfig();
      expect(c.profileKeys["env-bot"]).toBe("envbot-key-000000000000001");
      expect(c.keySources["env-bot"]).toBe("env");
      expect(c.profileKeys.researcher).toBe(TEST_KEYS.researcher);
      expect(cfg.agentRegistry(c).map((a) => a.name)).toContain("env-bot");
      const pub = await cfg.getHermesPublic();
      expect(JSON.stringify(pub)).not.toContain("envbot-key");
      expect(pub.profileKeys.find((p) => p.profile === "env-bot")?.source).toBe("env");
      const h = gateway({ profileKeys: { "env-bot": "envbot-key-000000000000001" }, servedProfiles: ["env-bot"] });
      await configure(h);
      await db.insert(schema.projectAgents).values({ projectId: project.id, profile: "env-bot" }).onConflictDoNothing();
      const r = await svc.dispatchAgent({ projectId: project.id, work: "from env", profile: "env-bot" }, user);
      expect(r.run.status).toBe("running");
      expect(h.calls.at(-1)).toMatchObject({ profile: "env-bot", auth: "Bearer envbot-key-000000000000001" });
    } finally {
      delete process.env.HERMES_KEY_ENV_BOT;
      delete process.env.HERMES_KEY_RESEARCHER;
    }
  });
});
