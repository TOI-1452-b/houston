// Per-agent Houston MCP tokens (dispatch v2 caller identity). The user creates one per agent in
// Settings › Hermes agents and puts it into that agent's Hermes MCP config. Stored as sha256 and
// shown once, like the owner's MCP token. Never returned by MCP.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { agentMcpTokens } from "@/db/schema";
import { randomToken, sha256 } from "@/lib/crypto";
import { AgentsError } from "./errors";
import { isValidProfileName } from "./hermes";

/** Creates (or replaces) the agent's token and returns it in plain text, once. */
export async function createAgentMcpToken(agent: string): Promise<string> {
  const name = agent.trim();
  if (!isValidProfileName(name)) throw new AgentsError(`Invalid agent name "${name}".`);
  const token = `cca_${randomToken(32)}`;
  await db
    .insert(agentMcpTokens)
    .values({ profile: name, tokenHash: sha256(token) })
    .onConflictDoUpdate({ target: agentMcpTokens.profile, set: { tokenHash: sha256(token), createdAt: new Date(), lastUsedAt: null } });
  return token;
}

export async function revokeAgentMcpToken(agent: string) {
  await db.delete(agentMcpTokens).where(eq(agentMcpTokens.profile, agent.trim()));
}

/** Which agents have a token (no hashes). */
export async function listAgentMcpTokens(): Promise<{ agent: string; createdAt: string; lastUsedAt: string | null }[]> {
  const rows = await db.select().from(agentMcpTokens).orderBy(agentMcpTokens.profile);
  return rows.map((r) => ({ agent: r.profile, createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }));
}

/** The agent a bearer token belongs to, or null. Marks it used. */
export async function agentForMcpToken(token: string): Promise<string | null> {
  const [row] = await db.select({ profile: agentMcpTokens.profile }).from(agentMcpTokens).where(eq(agentMcpTokens.tokenHash, sha256(token)));
  if (!row) return null;
  await db.update(agentMcpTokens).set({ lastUsedAt: new Date() }).where(eq(agentMcpTokens.profile, row.profile)).catch(() => {});
  return row.profile;
}
