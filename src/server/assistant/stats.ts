import "server-only";
// Assistant KPIs (VITA-104) and MCP call stats (VITA-112).
import { and, count, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { itemScores, mcpCalls, urgencyRules } from "@/db/schema";
import { getTimeZone } from "./profile";
import { zonedDayStart } from "./time";
import { getUrgencySettings } from "@/server/news/config";

export async function getAssistantStats() {
  const tz = await getTimeZone();
  const today = zonedDayStart(tz);
  const [[calls], [scored], [rules], [last], urgency] = await Promise.all([
    db.select({ n: count() }).from(mcpCalls).where(gte(mcpCalls.createdAt, today)),
    db.select({ n: count() }).from(itemScores).where(gte(itemScores.createdAt, today)),
    db.select({ n: count() }).from(urgencyRules).where(eq(urgencyRules.active, true)),
    db.select().from(mcpCalls).orderBy(desc(mcpCalls.createdAt)).limit(1),
    getUrgencySettings(),
  ]);
  return {
    mcpCallsToday: calls.n,
    itemsScoredToday: scored.n,
    activeRules: rules.n,
    urgencyThreshold: urgency.threshold,
    lastCall: last ? { tool: last.tool, at: last.createdAt.toISOString(), status: last.resultStatus } : null,
  };
}

export async function listMcpCalls(limit = 20, status?: "ok" | "error" | "denied") {
  const rows = await db
    .select({ id: mcpCalls.id, tool: mcpCalls.tool, args: mcpCalls.argsSummary, status: mcpCalls.resultStatus, inTok: mcpCalls.inputTokens, outTok: mcpCalls.outputTokens, costUsd: mcpCalls.costUsd, at: mcpCalls.createdAt })
    .from(mcpCalls)
    .where(status ? and(eq(mcpCalls.resultStatus, status)) : undefined)
    .orderBy(desc(mcpCalls.createdAt))
    .limit(Math.max(1, Math.min(100, limit)));
  // Usage as {input, output, costUsd}: key names containing "token" are dropped by the MCP redaction.
  return rows.map(({ inTok, outTok, costUsd, ...r }) => ({
    ...r,
    usage: inTok != null || costUsd != null ? { input: inTok ?? 0, output: outTok ?? 0, costUsd: costUsd ?? 0 } : null,
    at: r.at.toISOString(),
  }));
}

/** Calls per day for the last `days` days (oldest first), in the profile time zone. */
export async function mcpCallsPerDay(days = 7) {
  const tz = await getTimeZone();
  const from = zonedDayStart(tz, new Date(), -(days - 1));
  const rows = await db.select({ at: mcpCalls.createdAt }).from(mcpCalls).where(gte(mcpCalls.createdAt, from));
  const buckets = Array.from({ length: days }, (_, i) => ({ start: zonedDayStart(tz, new Date(), -(days - 1 - i)), n: 0 }));
  for (const r of rows) {
    for (let i = buckets.length - 1; i >= 0; i--) if (r.at >= buckets[i].start) { buckets[i].n++; break; }
  }
  return buckets.map((b) => b.n);
}
