// Agent teams, assignment-triggered runs, the project manager and agent-token scoping against a real
// Postgres and a fake Hermes (VITA-154, dispatch v2). Imported by service.test.ts so both suites share
// one database without running in parallel (each wipes it), and share its notify mock. Runs only when
// AGENTS_TEST_DATABASE_URL is set.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_KEYS, gateway, settleAll } from "./db-fixtures";
vi.mock("server-only", () => ({}));

const url = process.env.AGENTS_TEST_DATABASE_URL;

describe.skipIf(!url)("agent teams, assignment, project manager (db)", () => {
  let svc: typeof import("./service");
  let team: typeof import("./team");
  let cfg: typeof import("./config");
  let tokens: typeof import("./mcp-tokens");
  let server: typeof import("@/mcp/server");
  let schema: typeof import("@/db/schema");
  let db: typeof import("@/db").db;
  let projects: typeof import("@/server/projects/service");
  let tools: Record<string, import("@/mcp/types").ToolDef>;
  let projectTools: Record<string, import("@/mcp/types").ToolDef>;
  let A: { id: number; name: string };
  let B: { id: number; name: string };
  const user = { actor: "user" as const };
  const asAgent = (agent: string) => ({ kind: "agent" as const, agent });

  beforeAll(async () => {
    if (!process.env.ENCRYPTION_KEY) process.loadEnvFile(".env");
    process.env.DATABASE_URL = url;
    ({ db } = await import("@/db"));
    schema = await import("@/db/schema");
    svc = await import("./service");
    team = await import("./team");
    cfg = await import("./config");
    tokens = await import("./mcp-tokens");
    server = await import("@/mcp/server");
    projects = await import("@/server/projects/service");
    tools = Object.fromEntries((await import("@/mcp/tools/agents")).agentsTools.map((t) => [t.name, t]));
    projectTools = Object.fromEntries((await import("@/mcp/tools/projects")).projectsTools.map((t) => [t.name, t]));
    svc.setSleep(async () => {});
    (await import("./connection")).setProbeTimeout(200);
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
    const a = await projects.createProject({ name: "Launch site" }, user);
    const b = await projects.createProject({ name: "Side quest" }, user);
    A = { id: a.id, name: a.name };
    B = { id: b.id, name: b.name };
  });
  // The connection stays open: service.test.ts (which imports this file) closes it at the end.
  afterAll(() => svc.setHermesFetch(undefined));

  async function configure(h = gateway(), enabled = true) {
    svc.setHermesFetch(h.fetch);
    await cfg.saveBaseUrl("http://hermes.test:8642");
    await cfg.saveApiKey(h.key);
    for (const [p, k] of Object.entries(TEST_KEYS)) await cfg.saveProfileKey(p, k);
    await cfg.saveEnabled(enabled);
    return h;
  }
  beforeEach(async () => {
    svc.setHermesFetch(undefined);
    await settleAll(db, schema);
    (await import("@/mcp/guardrails")).resetRateLimit();
  });
  const runsOf = async (taskId: number) => {
    const { eq, asc } = await import("drizzle-orm");
    return db.select().from(schema.agentRuns).where(eq(schema.agentRuns.taskId, taskId)).orderBy(asc(schema.agentRuns.id));
  };
  const call = (name: string, args: Record<string, unknown>, caller?: ReturnType<typeof asAgent>) =>
    server.runTool(tools[name] ?? projectTools[name], args, caller);

  /* ---------------- registry and team ---------------- */

  it("listAgents: the static registry, each agent checked with its own key; no roster calls", async () => {
    const h = await configure();
    const r = await svc.listAgents();
    expect(r.agents.map((a) => a.name)).toEqual(["default", "pm-bot", "researcher", "writer"]);
    expect(r.unavailable.map((u) => [u.name, u.kind])).toEqual([
      ["ghost", "not_served"],
      ["stale", "key_rejected"],
    ]);
    expect(h.calls.some((c) => c.path === "/v1/profiles" || c.path === "/api/status")).toBe(false);
  });

  it("team: any registry agent can join (even while Hermes is off), others are rejected", async () => {
    await configure(gateway(), false);
    expect(await team.addAgentToProject(A.id, "Researcher", user)).toMatchObject({ agent: "researcher", added: true });
    expect((await team.addAgentToProject(A.id, "researcher", user)).added).toBe(false);
    await expect(team.addAgentToProject(A.id, "nobody", user)).rejects.toThrow(/No agent "nobody"/);
    const t = await team.projectTeam(A.id);
    expect(t.directory.error).toMatch(/switched off/);
    expect(t.members).toEqual([expect.objectContaining({ name: "researcher", availability: "unknown", role: null })]);
    await configure();
    await team.addAgentToProject(A.id, "pm-bot", user);
    await team.addAgentToProject(A.id, "default", user);
    expect(await team.teamNames(A.id)).toEqual(["researcher", "pm-bot", "default"]);
  });

  /* ---------------- assignment starts the work ---------------- */

  it("gate: assigning an agent that isn't on the team is rejected and nothing is assigned or started", async () => {
    const h = await configure();
    const task = await projects.createTask({ title: "Copy for the hero", projectId: A.id }, user);
    await expect(team.assignAgentToTask(task.id, "writer", user)).rejects.toThrow(/"writer" is not on the team of project "Launch site".*Team: researcher, pm-bot, default/);
    expect(await team.getTaskAgent(task.id)).toBeNull();
    expect(await runsOf(task.id)).toHaveLength(0);
    expect(h.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("assigning dispatches ONLY the ticket content (project, title, description, checklist, due, milestone, links, ids)", async () => {
    const h = await configure();
    const ms = await projects.createMilestone(A.id, { name: "Beta" }, user);
    const task = await projects.createTask(
      { title: "Competitor scan", description: "Compare the three closest tools.", projectId: A.id, milestoneId: ms.id, due: "2027-01-15" },
      user,
    );
    await projects.addChecklistItem(task.id, "Pricing pages", user);
    const r = await team.assignAgentToTask(task.id, "researcher", user);
    expect(r.agent).toBe("researcher");
    expect(r.run).toMatchObject({ status: "running", profile: "researcher", trigger: "assignment" });
    expect(r.message).toMatch(/researcher is assigned to "Competitor scan"\. Dispatched to researcher/);
    const post = h.calls.find((c) => c.method === "POST" && c.path === "/v1/runs")!;
    expect(post).toMatchObject({ profile: "researcher", auth: `Bearer ${TEST_KEYS.researcher}` });
    const input = (post.body as { input: string }).input;
    expect(input).toContain("Project: Launch site");
    expect(input).toContain("Task: Competitor scan");
    expect(input).toContain("Milestone: Beta");
    expect(input).toContain("Due: 2027-01-15");
    expect(input).toContain("Compare the three closest tools.");
    expect(input).toContain("- [ ] Pricing pages");
    expect(input).toContain(`project #${A.id}`);
    expect(input).toContain(`task #${task.id}`);
    expect(input).not.toMatch(/Load and follow|instructions/i);
  });

  it("re-saving the same assignee is a no-op: no second run, no Hermes call", async () => {
    const h = await configure();
    const task = await projects.createTask({ title: "Idempotent", projectId: A.id }, user);
    await team.assignAgentToTask(task.id, "researcher", user);
    const posts = () => h.calls.filter((c) => c.method === "POST").length;
    const before = posts();
    const again = await team.assignAgentToTask(task.id, "Researcher", user);
    expect(again.message).toMatch(/already assigned.*Nothing new started/);
    expect(again.run?.status).toBe("running");
    expect(posts()).toBe(before);
    expect(await runsOf(task.id)).toHaveLength(1);
    // The same assignment dispatched twice (double submit) replays instead of creating a second run.
    const as = (await team.getTaskAgent(task.id))!;
    const d = await svc.dispatchAssignment({ project: A, taskId: task.id, agent: "researcher", assignedAt: new Date(as.assignedAt) }, user);
    expect(d.replayed).toBe(true);
    expect(await runsOf(task.id)).toHaveLength(1);
  });

  it("reassigning stops the old agent's run first; unassigning stops the running run", async () => {
    const h = await configure();
    await team.addAgentToProject(A.id, "default", user);
    const task = await projects.createTask({ title: "Hand over", projectId: A.id }, user);
    const first = await team.assignAgentToTask(task.id, "researcher", user);
    const second = await team.assignAgentToTask(task.id, "default", user);
    expect(second.stopped).toBe(1);
    expect(second.message).toMatch(/researcher's run was stopped first/);
    const stop = h.calls.find((c) => c.path.endsWith("/stop"))!;
    expect(stop).toMatchObject({ profile: "researcher", path: `/v1/runs/${first.run!.hermesRunId}/stop` });
    expect(h.calls.findIndex((c) => c.path.endsWith("/stop"))).toBeLessThan(h.calls.findLastIndex((c) => c.method === "POST" && c.path === "/v1/runs"));
    const runs = await runsOf(task.id);
    expect(runs.map((r) => [r.profile ?? "default", r.status])).toEqual([
      ["researcher", "stopping"],
      ["default", "running"],
    ]);
    const off = await team.assignAgentToTask(task.id, null, user);
    expect(off).toMatchObject({ agent: null, previous: "default", stopped: 1 });
    expect(h.calls.at(-1)).toMatchObject({ profile: null, path: `/v1/runs/${second.run!.hermesRunId}/stop` });
    expect(await team.getTaskAgent(task.id)).toBeNull();
    await svc.processRuns();
    expect((await runsOf(task.id)).map((r) => r.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("assigning while Hermes is down keeps the assignment and queues the run for retry", async () => {
    await configure(gateway({ down: true }));
    const task = await projects.createTask({ title: "During a restart", projectId: A.id }, user);
    const r = await team.assignAgentToTask(task.id, "researcher", user);
    expect(r.agent).toBe("researcher");
    expect(r.run?.status).toBe("queued");
    expect(r.message).toMatch(/Queued: Hermes not reachable/);
  });

  /* ---------------- project manager ---------------- */

  it("project manager: must be on the team, one per project, owner only", async () => {
    await configure();
    await expect(team.setProjectManager(A.id, "writer", user)).rejects.toThrow(/not on the team/);
    expect((await team.setProjectManager(A.id, "researcher", user)).projectManager).toBe("researcher");
    const swap = await team.setProjectManager(A.id, "pm-bot", user);
    expect(swap).toMatchObject({ projectManager: "pm-bot", previous: "researcher" });
    expect((await team.teamWithRoles(A.id)).filter((m) => m.role === "project_manager")).toEqual([{ name: "pm-bot", role: "project_manager" }]);
    await expect(team.setProjectManager(A.id, null, { actor: "claude_mcp", agent: "pm-bot" })).rejects.toThrow(/only the owner/);
    await expect(team.addAgentToProject(A.id, "writer", { actor: "claude_mcp", agent: "pm-bot" })).rejects.toThrow(/only the owner/);
    expect((await team.setProjectManager(A.id, null, user)).projectManager).toBeNull();
    await team.setProjectManager(A.id, "pm-bot", user);
  });

  /* ---------------- agent tokens: caller identity and scope ---------------- */

  it("agent tokens: resolve to the agent, are revocable, and only expose the agent tool set", async () => {
    const tok = await tokens.createAgentMcpToken("pm-bot");
    expect(await server.resolveMcpCaller(`Bearer ${tok}`)).toEqual({ kind: "agent", agent: "pm-bot" });
    expect(await server.resolveMcpCaller("Bearer nope")).toBeNull();
    const { agentMayUseTool } = await import("./scope");
    for (const t of ["get_project", "update_task", "assign_agent_to_task", "notify_me", "get_project_agents"]) expect(agentMayUseTool(t)).toBe(true);
    for (const t of ["delete_task", "send_mail", "set_project_manager", "add_agent_to_project", "update_settings", "list_projects"]) expect(agentMayUseTool(t)).toBe(false);
    await tokens.revokeAgentMcpToken("pm-bot");
    expect(await server.resolveMcpCaller(`Bearer ${tok}`)).toBeNull();
  });

  it("the PM agent assigns inside its project, only to that project's team, and is recorded as itself", async () => {
    const h = await configure();
    const task = await projects.createTask({ title: "PM delegated", projectId: A.id }, user);
    const ok = await call("assign_agent_to_task", { task: task.id, agent: "researcher" }, asAgent("pm-bot"));
    expect(ok.isError).toBe(false);
    expect(ok.payload.data).toMatchObject({ agent: "researcher", run: { status: "running" } });
    const [run] = await runsOf(task.id);
    expect(run).toMatchObject({ trigger: "assignment", triggeredBy: "agent:pm-bot" });
    expect(h.calls.at(-1)).toMatchObject({ profile: "researcher", auth: `Bearer ${TEST_KEYS.researcher}` });
    const { eq } = await import("drizzle-orm");
    const acts = await db.select().from(schema.activity).where(eq(schema.activity.taskId, task.id));
    expect(acts.map((a) => a.text)).toEqual(expect.arrayContaining([`Agent researcher assigned to "PM delegated" by agent pm-bot`, "Agent pm-bot called assign_agent_to_task"]));

    // Not on the team → the gate.
    const gate = await call("assign_agent_to_task", { task: task.id, agent: "writer" }, asAgent("pm-bot"));
    expect(gate.payload.error).toMatch(/"writer" is not on the team of project "Launch site"/);
    // A project it isn't on.
    const other = await projects.createTask({ title: "Not mine", projectId: B.id }, user);
    const outside = await call("assign_agent_to_task", { task: other.id, agent: "researcher" }, asAgent("pm-bot"));
    expect(outside.payload.error).toMatch(/not on the team of project #/);
    // A team member that isn't the PM.
    const notPm = await call("assign_agent_to_task", { task: task.id, agent: "default" }, asAgent("researcher"));
    expect(notPm.payload.error).toMatch(/Only the project manager can use assign_agent_to_task/);
    // Tools outside the agent set.
    expect((await call("set_project_manager", { project: A.id, agent: "researcher" }, asAgent("pm-bot"))).payload.error).toMatch(/can't use set_project_manager/);
    // The owner's token is unscoped.
    expect((await call("assign_agent_to_task", { task: other.id, agent: "researcher" })).payload.error).toMatch(/not on the team of project "Side quest"/);
  });

  it("PM agent: creates tasks and milestones in its project; workers update only their own tasks", async () => {
    await configure();
    const add = await call("add_task", { title: "Write FAQ", project: A.id }, asAgent("pm-bot"));
    expect(add.isError).toBe(false);
    expect((await call("add_task", { title: "Elsewhere", project: B.id }, asAgent("pm-bot"))).payload.error).toMatch(/not on the team/);
    expect((await call("add_milestone", { project: A.id, name: "GA" }, asAgent("pm-bot"))).isError).toBe(false);
    expect((await call("list_tasks", {}, asAgent("pm-bot"))).payload.error).toMatch(/Give the project/);
    expect((await call("list_tasks", { project: A.id }, asAgent("pm-bot"))).isError).toBe(false);

    const mine = await projects.createTask({ title: "Researcher's", projectId: A.id }, user);
    const notMine = await projects.createTask({ title: "Someone else's", projectId: A.id }, user);
    await team.assignAgentToTask(mine.id, "researcher", user);
    expect((await call("update_task", { task: mine.id, description: "Found 3 sources." }, asAgent("researcher"))).isError).toBe(false);
    expect((await call("update_task", { task: notMine.id, description: "x" }, asAgent("researcher"))).payload.error).toMatch(/isn't assigned to agent "researcher"/);
    expect((await call("update_task", { task: notMine.id, description: "PM may" }, asAgent("pm-bot"))).isError).toBe(false);
    // Moving a task to another project needs PM rights in both.
    expect((await call("update_task", { task: mine.id, project: B.id }, asAgent("researcher"))).payload.error).toMatch(/not on the team/);
  });

  /* ---------------- MCP read tools ---------------- */

  it("get_project_agents, get_task_agent, list_agent_tasks; get_project / get_task include PM and run", async () => {
    await configure();
    const task = await projects.createTask({ title: "Read me", projectId: A.id }, user);
    await team.assignAgentToTask(task.id, "researcher", user);

    const pa = (await call("get_project_agents", { project: A.id })).payload.data as Record<string, unknown>;
    expect(pa.project_manager).toBe("pm-bot");
    expect(pa.team).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "pm-bot", role: "project_manager", availability: "served" }),
        expect.objectContaining({ name: "researcher", role: null, availability: "served" }),
      ]),
    );
    expect((pa.active_runs as { task_id: number }[]).some((r) => r.task_id === task.id)).toBe(true);

    const ta = (await call("get_task_agent", { task: task.id }, asAgent("pm-bot"))).payload.data as Record<string, unknown>;
    expect(ta).toMatchObject({ agent: { name: "researcher" }, project_manager: "pm-bot", run_is_active: true, run: { status: "running", trigger: "assignment" } });

    const lt = (await call("list_agent_tasks", { agent: "researcher", project: A.id })).payload.data as { id: number; run: { status: string } | null }[];
    expect(lt.find((t) => t.id === task.id)?.run?.status).toBe("running");
    expect((await call("list_agent_tasks", {}, asAgent("researcher"))).payload.error).toBeUndefined();

    const gp = (await call("get_project", { project: A.id })).payload.data as Record<string, unknown>;
    expect(gp.project_manager).toBe("pm-bot");
    expect(gp.agent_team).toEqual(expect.arrayContaining([{ name: "pm-bot", role: "project_manager" }]));
    const gt = (await call("get_task", { task: task.id })).payload.data as Record<string, unknown>;
    expect(gt).toMatchObject({ agent: { name: "researcher" }, project_manager: "pm-bot", agent_run: { status: "running", active: true } });

    const sp = await call("set_project_manager", { project: A.id, agent: "researcher" });
    expect(sp.payload.data).toMatchObject({ project_manager: "researcher", previous: "pm-bot" });
    await team.setProjectManager(A.id, "pm-bot", user);
  });

  it("removing the PM from the team drops the role; its assignees stay but can't start new work", async () => {
    await configure();
    await team.addAgentToProject(A.id, "writer", user);
    const task = await projects.createTask({ title: "Writer task", projectId: A.id }, user);
    await team.assignAgentToTask(task.id, "writer", user);
    await team.setProjectManager(A.id, "writer", user);
    const r = await team.removeAgentFromProject(A.id, "writer", user);
    expect(r.stillAssigned).toBe(1);
    expect(await team.teamWithRoles(A.id)).not.toContainEqual(expect.objectContaining({ name: "writer" }));
    expect((await team.projectTeam(A.id)).projectManager).toBeNull();
    await expect(svc.dispatchAgent({ taskId: task.id }, user)).rejects.toThrow(/not on the team/);
    await team.setProjectManager(A.id, "pm-bot", user);
  });
});
