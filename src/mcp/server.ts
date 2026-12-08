import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { mcpCalls, mcpTokens } from "@/db/schema";
import { sha256, randomToken } from "@/lib/crypto";
import { getActiveModules } from "@/server/dashboard";
import { TOOL_GROUPS } from "./registry";
import { redact, summarizeArgs } from "./guardrails";
import type { ToolDef } from "./types";
import { registerReadingResources } from "./tools/reading-resources";

const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Builds a fresh MCP server exposing only tools of active modules. */
export async function buildMcpServer() {
  const server = new McpServer({ name: "command-center", version: "0.1.0" });
  const active = await getActiveModules();
  for (const g of TOOL_GROUPS) {
    if (g.module !== "core" && !active.has(g.module)) continue;
    for (const t of g.tools) register(server, t);
  }
  if (active.has("reading")) registerReadingResources(server);
  return server;
}

function register(server: McpServer, t: ToolDef) {
  const shape = t.destructive ? { ...t.input, confirm: z.boolean().optional().describe("Must be true to run.") } : t.input;
  server.registerTool(
    t.name,
    {
      description: t.description,
      inputSchema: shape,
      annotations: { readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive },
    },
    async (args: Record<string, unknown>) => {
      if (t.destructive && args.confirm !== true) {
        await log(t.name, args, "denied");
        return text({ error: "This action deletes data. Ask the user, then call again with confirm: true." }, true);
      }
      try {
        const res = await t.handler(args as never);
        await log(t.name, args, res.error ? "error" : "ok");
        const payload: Record<string, unknown> = { ...(res.error ? { error: res.error } : {}), data: redact(res.data) };
        if (res.link) payload.link = res.link.startsWith("http") ? res.link : `${appUrl()}${res.link}`;
        return text(payload, !!res.error);
      } catch (e) {
        await log(t.name, args, "error");
        return text({ error: e instanceof Error ? e.message : String(e) }, true);
      }
    },
  );
}

function text(obj: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }], isError };
}

async function log(tool: string, args: unknown, status: "ok" | "error" | "denied") {
  try {
    await db.insert(mcpCalls).values({ tool, argsSummary: summarizeArgs(args), resultStatus: status });
  } catch {}
}

/* ---- Token handling: stored as sha256 hash, shown once. ---- */

export async function verifyMcpToken(header: string | null): Promise<boolean> {
  if (!header?.startsWith("Bearer ")) return false;
  const hash = sha256(header.slice(7).trim());
  const [row] = await db
    .select({ id: mcpTokens.id })
    .from(mcpTokens)
    .where(and(eq(mcpTokens.tokenHash, hash), isNull(mcpTokens.revokedAt)));
  return !!row;
}

/** Revokes all existing tokens and returns a new plain token (show once). */
export async function rotateMcpToken(): Promise<string> {
  const token = `cc_${randomToken(32)}`;
  await db.update(mcpTokens).set({ revokedAt: new Date() }).where(isNull(mcpTokens.revokedAt));
  await db.insert(mcpTokens).values({ tokenHash: sha256(token) });
  return token;
}
