// The project agent team is the gate (dispatch v2): only agents on a project's team take tasks in
// that project, whoever asks (UI, MCP, worker). The project manager (at most one per project, on the
// team) may assign and dispatch inside its project; an agent caller that isn't the PM may not.
// DB only, no Hermes call.
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectAgents } from "@/db/schema";
import type { Ctx } from "@/server/projects/service";
import { AgentsError } from "./errors";

/** Ctx plus the calling agent when the caller used an agent's own MCP token. */
export type AgentCtx = Ctx & { agent?: string | null };

/** For the audit trail: "agent:<name>" for an agent caller, else the actor. */
export const triggeredBy = (ctx: AgentCtx) => (ctx.agent ? `agent:${ctx.agent}` : ctx.actor);

export const PM_ROLE = "project_manager" as const;

export async function teamRows(projectId: number) {
  return db
    .select({ profile: projectAgents.profile, role: projectAgents.role })
    .from(projectAgents)
    .where(eq(projectAgents.projectId, projectId))
    .orderBy(asc(projectAgents.addedAt), asc(projectAgents.profile));
}

/**
 * Throws unless `agent` is on the project's team. Matching is case-insensitive; returns the stored
 * name. The error names the team so the caller can pick a valid agent.
 */
export async function requireOnTeam(project: { id: number; name: string }, agent: string): Promise<string> {
  const rows = await teamRows(project.id);
  const q = agent.trim().toLowerCase();
  const hit = rows.find((r) => r.profile.toLowerCase() === q);
  if (hit) return hit.profile;
  const team = rows.map((r) => r.profile);
  throw new AgentsError(
    `Agent "${agent.trim()}" is not on the team of project "${project.name}". Only the project's agents can take its tasks. ` +
      (team.length ? `Team: ${team.join(", ")}.` : "The team is empty: add agents to the project first."),
  );
}

export async function projectManagerOf(projectId: number): Promise<string | null> {
  const [r] = await db
    .select({ profile: projectAgents.profile })
    .from(projectAgents)
    .where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.role, PM_ROLE)));
  return r?.profile ?? null;
}

/** An agent caller may assign, dispatch or stop work in a project only as its project manager. */
export async function assertMayManage(ctx: AgentCtx, project: { id: number; name: string }) {
  if (!ctx.agent) return;
  const pm = await projectManagerOf(project.id);
  if (pm !== ctx.agent)
    throw new AgentsError(
      `Agent "${ctx.agent}" is not the project manager of "${project.name}"${pm ? ` (the PM is ${pm})` : ""}, so it can't assign or start work there.`,
    );
}

/** Projects whose team includes the agent, with its role there. */
export async function agentProjects(agent: string): Promise<{ projectId: number; role: string | null }[]> {
  return db.select({ projectId: projectAgents.projectId, role: projectAgents.role }).from(projectAgents).where(eq(projectAgents.profile, agent));
}
