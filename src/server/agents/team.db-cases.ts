// Agent teams and assignees against a real Postgres and a fake Hermes with several profiles
// (served, unkeyed, parked). Imported by service.test.ts so both suites share one database without
// running in parallel (each wipes it). Runs only when AGENTS_TEST_DATABASE_URL is set, e.g.
//   AGENTS_TEST_DATABASE_URL=postgres://houston:houston@localhost:5433/houston_agentassign_test pnpm test
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeHermes } from "./fake-hermes";
vi.mock("server-only", () => ({}));

const url = process.env.AGENTS_TEST_DATABASE_URL;

describe.skipIf(!url)("agent teams and assignees (db)", () => {
  let svc: typeof import("./service");
  let team: typeof import("./team");
  let cfg: typeof import("./config");
  let schema: typeof import("@/db/schema");
  let db: typeof import("@/db").db;
  let projects: typeof import("@/server/projects/service");
  let tools: Record<string, import("@/mcp/types").ToolDef>;
  let projectTools: Record<string, import("@/mcp/types").ToolDef>;
  let projectId: number;
  let otherProjectId: number;
  const mcp = { actor: "claude_mcp" as const };
  const KEYS = { researcher: "researcher-key-00000000001", writer: "writer-key-000000000000001", "inbox-triage": "triage-key-0000000000001" };

  const hermes = () =>
    fakeHermes({
      profileKeys: KEYS,
      features: { profile_roster: true },
      profiles: {
        profiles: [
          { name: "default", description: "General helper" },
          { name: "researcher", description: "Finds sources and summarizes them" },
          { name: "writer", description: "Drafts copy" },
          { name: "inbox-triage", description: "Sorts mail" },
          { name: "pr-reviewer", description: "Reviews pull requests" },
        ],
      },
      status: { gateway_shared_with: ["researcher", "writer", "inbox-triage", "pr-reviewer"], parked_profiles: ["inbox-triage"] },
    });

  beforeAll(async () => {
    if (!process.env.ENCRYPTION_KEY) process.loadEnvFile(".env");
    process.env.DATABASE_URL = url;
    ({ db } = await import("@/db"));
    schema = await import("@/db/schema");
    svc = await import("./service");
    team = await import("./team");
    cfg = await import("./config");
    projects = await import("@/server/projects/service");
    tools = Object.fromEntries((await import("@/mcp/tools/agents")).agentsTools.map((t) => [t.name, t]));
    projectTools = Object.fromEntries((await import("@/mcp/tools/projects")).projectsTools.map((t) => [t.name, t]));
    svc.setSleep(async () => {});
    const { like } = await import("drizzle-orm");
    await db.delete(schema.agentRuns);
    await db.delete(schema.taskAgentAssignees);
    await db.delete(schema.projectAgents);
    await db.delete(schema.activity);
    await db.delete(schema.tasks);
    await db.delete(schema.projects);
    await db.delete(schema.settings).where(like(schema.settings.key, "hermes.%"));
    projectId = (await projects.createProject({ name: "Launch site" }, { actor: "user" })).id;
    otherProjectId = (await projects.createProject({ name: "Side quest" }, { actor: "user" })).id;
  });
  // The connection stays open: service.test.ts (which imports this file) closes it at the end.
  afterAll(() => svc.setHermesFetch(undefined));

  async function configure(h = hermes(), enabled = true) {
    svc.setHermesFetch(h.fetch);
    await cfg.saveBaseUrl("http://hermes.test:8642");
    await cfg.saveApiKey(h.key);
    for (const [p, k] of Object.entries(KEYS)) await cfg.saveProfileKey(p, k);
    await cfg.saveEnabled(enabled);
    return h;
  }
  beforeEach(() => svc.setHermesFetch(undefined));

  it("listAgents tags why an agent is unavailable", async () => {
    await configure();
    const r = await svc.listAgents();
    expect(r.agents.map((a) => a.name)).toEqual(["default", "researcher", "writer"]);
    expect(r.unavailable.map((u) => [u.name, u.kind])).toEqual([
      ["inbox-triage", "parked"],
      ["pr-reviewer", "no_key"],
    ]);
  });

  it("adds only available agents to a project, idempotently, and logs activity", async () => {
    await configure();
    const a = await team.addAgentToProject(projectId, "Researcher", mcp);
    expect(a).toMatchObject({ agent: "researcher", added: true });
    expect((await team.addAgentToProject(projectId, "researcher", mcp)).added).toBe(false);
    await expect(team.addAgentToProject(projectId, "inbox-triage", mcp)).rejects.toThrow(/not available: Installed but not served/);
    await expect(team.addAgentToProject(projectId, "pr-reviewer", mcp)).rejects.toThrow(/no API key/);
    await expect(team.addAgentToProject(projectId, "ghost", mcp)).rejects.toThrow(/No agent "ghost"/);
    expect(await team.teamNames(projectId)).toEqual(["researcher"]);
    const acts = await db.select().from(schema.activity);
    expect(acts.filter((x) => x.text === "Agent researcher added to the team")).toHaveLength(1);
  });

  it("refuses everything while Hermes is off, but the roster still renders with the reason", async () => {
    await configure(hermes(), false);
    await expect(team.addAgentToProject(projectId, "writer", mcp)).rejects.toThrow(/switched off/);
    const t = await team.projectTeam(projectId);
    expect(t.directory.error).toMatch(/switched off/);
    expect(t.members).toEqual([expect.objectContaining({ name: "researcher", availability: "unknown" })]);
  });

  it("projectTeam: availability, candidates (available first), run and task counts", async () => {
    await configure();
    const task = await projects.createTask({ title: "Competitor scan", projectId }, mcp);
    await team.assignAgentToTask(task.id, "researcher", mcp);
    await svc.dispatchAgent({ taskId: task.id }, mcp);
    const t = await team.projectTeam(projectId);
    expect(t.members).toEqual([
      expect.objectContaining({ name: "researcher", availability: "served", description: "Finds sources and summarizes them", activeRuns: 1, assignedTasks: 1 }),
    ]);
    expect(t.candidates.map((c) => [c.name, c.availability])).toEqual([
      ["default", "served"],
      ["writer", "served"],
      ["inbox-triage", "parked"],
      ["pr-reviewer", "no_key"],
    ]);
  });

  it("an agent that disappears from Hermes shows as missing", async () => {
    const h = await configure();
    await db.insert(schema.projectAgents).values({ projectId: otherProjectId, profile: "retired-bot" });
    const t = await team.projectTeam(otherProjectId);
    expect(t.members[0]).toMatchObject({ name: "retired-bot", availability: "missing" });
    expect(h.calls.some((c) => c.path === "/v1/profiles")).toBe(true);
    await db.delete(schema.projectAgents);
    await team.addAgentToProject(projectId, "researcher", mcp);
  });

  it("assigning joins the team, never dispatches, and can be cleared", async () => {
    const h = await configure();
    const task = await projects.createTask({ title: "Draft launch post", projectId }, mcp);
    const runsBefore = (await db.select().from(schema.agentRuns)).length;
    const r = await team.assignAgentToTask(task.id, "writer", mcp);
    expect(r).toMatchObject({ agent: "writer", joinedTeam: true, previous: null });
    expect(r.message).toMatch(/Nothing runs yet/);
    expect((await db.select().from(schema.agentRuns)).length).toBe(runsBefore);
    expect(h.calls.some((c) => c.method === "POST")).toBe(false);
    expect(await team.teamNames(projectId)).toContain("writer");
    expect(await team.getTaskAgent(task.id)).toMatchObject({ name: "writer", assignedBy: "claude_mcp" });
    await expect(team.assignAgentToTask(task.id, "inbox-triage", mcp)).rejects.toThrow(/parked/);
    expect((await team.getTaskAgent(task.id))!.name).toBe("writer");
    const cleared = await team.assignAgentToTask(task.id, null, mcp);
    expect(cleared).toMatchObject({ agent: null, previous: "writer" });
    expect(await team.getTaskAgent(task.id)).toBeNull();
  });

  it("tasks without a project can't get an agent", async () => {
    await configure();
    const loose = await projects.createTask({ title: "Loose" }, mcp);
    await expect(team.assignAgentToTask(loose.id, "writer", mcp)).rejects.toThrow(/has no project/);
  });

  it("dispatch with only a task uses its assignee, its project and its text", async () => {
    const h = await configure();
    const task = await projects.createTask({ title: "Find 5 sources", description: "On edge caching", projectId }, mcp);
    await team.assignAgentToTask(task.id, "researcher", mcp);
    const r = await svc.dispatchAgent({ taskId: task.id }, mcp);
    expect(r).toMatchObject({ agentSource: "assignee", project: { id: projectId }, task: { id: task.id } });
    expect(r.run.profile).toBe("researcher");
    const post = h.calls.filter((c) => c.method === "POST" && c.path === "/v1/runs").at(-1)!;
    expect(post.profile).toBe("researcher");
    expect(post.auth).toBe(`Bearer ${KEYS.researcher}`);
    expect((post.body as { input: string }).input).toMatch(/^Work on this task: Find 5 sources\n\nOn edge caching/);
    // An explicit profile still wins; "default" means the default agent.
    const d = await svc.dispatchAgent({ taskId: task.id, work: "Quick check", profile: "default" }, mcp);
    expect(d).toMatchObject({ agentSource: "default" });
    expect(d.run.profile).toBeNull();
    // A run without a task creates one, assigned to the agent that runs it.
    const fresh = await svc.dispatchAgent({ projectId, work: "Outline the docs", profile: "writer" }, mcp);
    expect(await team.getTaskAgent(fresh.task.id)).toMatchObject({ name: "writer" });
    // Unassigned task → default agent.
    const plain = await projects.createTask({ title: "Plain", projectId }, mcp);
    expect((await svc.dispatchAgent({ taskId: plain.id }, mcp)).run.profile).toBeNull();
  });

  it("removing an agent keeps its task assignments and says so", async () => {
    await configure();
    const task = await projects.createTask({ title: "Polish copy", projectId }, mcp);
    await team.assignAgentToTask(task.id, "writer", mcp);
    const r = await team.removeAgentFromProject(projectId, "Writer", mcp);
    expect(r.agent).toBe("writer");
    expect(r.stillAssigned).toBeGreaterThan(0);
    expect(r.message).toMatch(/stays? assigned/);
    expect(await team.teamNames(projectId)).not.toContain("writer");
    expect((await team.getTaskAgent(task.id))!.name).toBe("writer");
    await expect(team.removeAgentFromProject(projectId, "writer", mcp)).rejects.toThrow(/not on the Launch site team/);
  });

  it("page data needs no Hermes call", async () => {
    const h = await configure();
    const before = h.calls.length;
    const d = await team.projectAgentsPageData(projectId);
    expect(h.calls.length).toBe(before);
    expect(d!.team).toContain("researcher");
    expect(Object.values(d!.assignees)).toContain("researcher");
  });

  /* ---------------- No roster (every Hermes release so far) ---------------- */

  it("without a roster, keyed profiles are agents when they answer with their own key; the rest say why", async () => {
    // Houston holds keys for researcher, writer and inbox-triage (KEYS) and a stale one for pr-reviewer.
    await cfg.saveProfileKey("pr-reviewer", "stale-reviewer-key-00000001");
    await cfg.saveProfileKey("slow-bot", "slow-bot-key-0000000000001");
    await cfg.saveProfileDescription("writer", "Drafts launch copy");
    await cfg.saveProfileDescription("inbox-triage", "Sorts mail");
    const h = fakeHermes({
      profileKeys: { ...KEYS, "pr-reviewer": "the-current-reviewer-key-01", "slow-bot": "slow-bot-key-0000000000001" },
      // inbox-triage isn't routed (multi-agent routing doesn't know it); no profile_roster feature.
      servedProfiles: ["researcher", "writer", "pr-reviewer", "slow-bot"],
      profileCapabilities: { researcher: { description: "Finds sources (from Hermes)" } },
      hangProfiles: ["slow-bot"],
    });
    await configure(h);
    const conn = await import("./connection");
    conn.setProbeTimeout(300);
    const t0 = Date.now();
    const r = await svc.listAgents();
    expect(Date.now() - t0).toBeLessThan(1500); // probes run in parallel with a short timeout
    expect(r.agents).toEqual([
      { name: "default", description: "The gateway's default agent", isDefault: true },
      { name: "researcher", description: "Finds sources (from Hermes)", isDefault: false },
      { name: "writer", description: "Drafts launch copy", isDefault: false },
    ]);
    expect(r.unavailable.map((u) => [u.name, u.kind, u.reason, u.description])).toEqual([
      ["inbox-triage", "not_served", expect.stringMatching(/^Hermes doesn't serve this profile/), "Sorts mail"],
      ["pr-reviewer", "key_rejected", "Key rejected by Hermes", null],
      ["slow-bot", "unreachable", "Could not reach it", null],
    ]);
    // Each probe used that profile's own key.
    const caps = h.calls.filter((c) => c.path === "/v1/capabilities" && c.profile === "researcher");
    expect(caps.at(-1)!.auth).toBe(`Bearer ${KEYS.researcher}`);

    // The team picks it up: researcher can be added, inbox-triage can't (with the reason).
    const team2 = await team.projectTeam(otherProjectId);
    expect(team2.candidates.find((c) => c.name === "inbox-triage")).toMatchObject({ availability: "not_served" });
    await expect(team.addAgentToProject(otherProjectId, "pr-reviewer", mcp)).rejects.toThrow(/Key rejected by Hermes/);
    expect((await team.addAgentToProject(otherProjectId, "writer", mcp)).added).toBe(true);

    // Test connection shows the same per-profile result, with the user's labels filled in.
    const test = await svc.testConnection();
    expect(test.profileChecks!.map((x) => [x.name, x.status, x.description])).toEqual([
      ["inbox-triage", "not_served", "Sorts mail"],
      ["pr-reviewer", "key_rejected", null],
      ["researcher", "ok", "Finds sources (from Hermes)"],
      ["slow-bot", "unreachable", null],
      ["writer", "ok", "Drafts launch copy"],
    ]);
    const pub = await cfg.getHermesPublic();
    expect(pub.profileKeys.find((p) => p.profile === "writer")).toMatchObject({ description: "Drafts launch copy" });
    expect(JSON.stringify([r, test, pub])).not.toContain(KEYS.writer);

    // Removing the key removes the description too; an empty description clears it.
    await cfg.removeProfileKey("slow-bot");
    await cfg.removeProfileKey("pr-reviewer");
    await cfg.saveProfileDescription("inbox-triage", "  ");
    expect((await cfg.getHermesConfig()).profileDescriptions).toEqual({ writer: "Drafts launch copy" });
    await cfg.saveProfileDescription("writer", "");
    await db.delete(schema.projectAgents).where((await import("drizzle-orm")).eq(schema.projectAgents.projectId, otherProjectId));
    conn.setProbeTimeout(4000);
  }, 20_000);

  /* ---------------- MCP ---------------- */

  it("MCP: list/add/remove project agents with links; remove is destructive with a preview", async () => {
    const h = await configure();
    expect(tools.remove_agent_from_project.destructive).toBe(true);
    expect(tools.list_project_agents.readOnly).toBe(true);

    const add = await tools.add_agent_to_project.handler({ project: "Launch site", agent: "writer" });
    expect(add).toMatchObject({ data: { agent: "writer", added: true }, link: `/projects/${projectId}?agents=1` });
    const bad = await tools.add_agent_to_project.handler({ project: "Launch site", agent: "pr-reviewer" });
    expect(bad.error).toMatch(/no API key/);
    expect(bad.link).toContain("hermes");

    const list = await tools.list_project_agents.handler({ project: projectId });
    const data = list.data as { team: { name: string; availability: string }[]; can_add: { name: string }[]; unavailable: { name: string; availability: string }[] };
    expect(data.team.map((m) => m.name)).toEqual(expect.arrayContaining(["researcher", "writer"]));
    expect(data.can_add.map((c) => c.name)).toEqual(["default"]);
    expect(data.unavailable).toEqual([
      { name: "inbox-triage", availability: "parked", reason: expect.any(String) },
      { name: "pr-reviewer", availability: "no_key", reason: expect.any(String) },
    ]);
    expect(list.link).toBe(`/projects/${projectId}?agents=1`);

    const preview = await tools.remove_agent_from_project.preview!({ project: projectId, agent: "writer" });
    expect(preview.data).toMatchObject({ wouldRemove: { agent: "writer" } });
    const removed = await tools.remove_agent_from_project.handler({ project: projectId, agent: "writer" });
    expect((removed.data as { team: string[] }).team).not.toContain("writer");
    const text = JSON.stringify([add, list, removed]);
    for (const k of [h.key, ...Object.values(KEYS)]) expect(text).not.toContain(k);
  });

  it("MCP: assign_agent_to_task by code, then dispatch_agent with only task_id runs the assignee", async () => {
    const h = await configure();
    const task = await projects.createTask({ title: "Benchmark CDNs", projectId }, mcp);
    const code = `TASK-${String(task.id).padStart(2, "0")}`;
    const a = await tools.assign_agent_to_task.handler({ task: code, agent: "researcher" });
    expect(a).toMatchObject({ data: { agent: "researcher", task: { id: task.id } }, link: `/projects/${projectId}?task=${task.id}` });
    expect(h.calls.some((c) => c.method === "POST")).toBe(false);

    const d = await tools.dispatch_agent.handler({ task_id: code });
    expect(d.data).toMatchObject({ profile: "researcher", agent_source: "assignee", status: "running", task: { id: task.id } });
    expect(d.link).toBe(`/projects/${projectId}?task=${task.id}`);

    const missing = await tools.dispatch_agent.handler({});
    expect(missing.error).toMatch(/Give project/);

    const un = await tools.assign_agent_to_task.handler({ task: task.id, agent: null });
    expect(un.data).toMatchObject({ agent: null, previous: "researcher" });
    const parked = await tools.assign_agent_to_task.handler({ task: task.id, agent: "inbox-triage" });
    expect(parked.error).toMatch(/parked/);
  });

  it("MCP: get_task and get_project include the agent assignee and the team", async () => {
    await configure();
    const task = await projects.createTask({ title: "Write FAQ", projectId }, mcp);
    await team.assignAgentToTask(task.id, "writer", mcp);
    const t = await projectTools.get_task.handler({ task: task.id });
    expect(t.data).toMatchObject({ agent: { name: "writer", assignedBy: "claude_mcp" }, agent_team: expect.arrayContaining(["researcher", "writer"]) });
    const p = await projectTools.get_project.handler({ project: projectId });
    const pd = p.data as { agent_team: string[]; board: Record<string, { id: number; agent: string | null }[]> };
    expect(pd.agent_team).toEqual(expect.arrayContaining(["researcher", "writer"]));
    expect(pd.board.todo.find((x) => x.id === task.id)!.agent).toBe("writer");
  });
});
