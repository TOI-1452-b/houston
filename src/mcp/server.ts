import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { activity, mcpCalls, mcpTokens } from "@/db/schema";
import { sha256, randomToken } from "@/lib/crypto";
import { getActiveModules } from "@/server/dashboard";
import { TOOL_GROUPS } from "./registry";
import {
  collectSecretValues,
  rateLimit,
  RATE_LIMIT_PER_MINUTE,
  RefError,
  absolutizeLinks,
  redact,
  scrubSecrets,
  shortError,
  summarizeArgs,
  toolPolicyViolation,
} from "./guardrails";
import type { ToolDef, ToolResult } from "./types";
import { registerReadingResources } from "./tools/reading-resources";

const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Tools exposed right now: core + tools of active modules, minus anything the guardrails forbid. */
export async function exposedTools(): Promise<{ module: string; tool: ToolDef }[]> {
  const active = await getActiveModules();
  const out: { module: string; tool: ToolDef }[] = [];
  const seen = new Set<string>();
  for (const g of TOOL_GROUPS) {
    if (g.module !== "core" && !active.has(g.module)) continue;
    for (const t of g.tools) {
      const why = toolPolicyViolation(t);
      if (why) {
        console.warn(`[mcp] not exposing ${t.name}: ${why}`);
        continue;
      }
      if (seen.has(t.name)) {
        console.warn(`[mcp] duplicate tool name ${t.name} in module ${g.module}; only the first one is exposed`);
        continue;
      }
      seen.add(t.name);
      out.push({ module: g.module, tool: t });
    }
  }
  return out;
}

/** Builds a fresh MCP server exposing only tools of active modules. */
export async function buildMcpServer() {
  const server = new McpServer(
    { name: "command-center", version: "0.2.0" },
    {
      instructions:
        "A personal Command Center dashboard. Start with get_overview. IDs can also be unique names. " +
        "Deletes need confirm: true (ask the user first). Responses include `link` to open the item in the dashboard.",
    },
  );
  for (const { tool } of await exposedTools()) register(server, tool);
  if ((await getActiveModules()).has("reading")) registerReadingResources(server);
  return server;
}

function inputShape(t: ToolDef) {
  return t.destructive
    ? { ...t.input, confirm: z.boolean().optional().describe("Must be true to delete. Without it you get a preview.") }
    : t.input;
}

export type ToolCallOutcome = { payload: Record<string, unknown>; isError: boolean };

/**
 * Runs one tool through every guardrail: rate limit, confirm-on-delete (preview), redaction,
 * secret scrubbing, deep links and the mcp_calls log. Used by the MCP server and the secrets test.
 */
export async function runTool(t: ToolDef, args: Record<string, unknown>): Promise<ToolCallOutcome> {
  const secrets = await collectSecretValues();
  const finish = async (payload: Record<string, unknown>, status: "ok" | "error" | "denied", usage?: ToolResult["usage"]) => {
    await log(t.name, args, status, secrets, usage);
    const clean = JSON.parse(scrubSecrets(JSON.stringify(payload), secrets)) as Record<string, unknown>;
    return { payload: clean, isError: status !== "ok" };
  };

  const wait = rateLimit();
  if (wait) return finish({ error: `Rate limit: ${RATE_LIMIT_PER_MINUTE} calls per minute. Try again in ${wait} s.` }, "denied");

  if (t.destructive && args.confirm !== true) {
    let preview: unknown = undefined;
    let link: string | undefined;
    if (t.preview) {
      try {
        const p = await t.preview(args as never);
        if (p.error) return finish({ error: p.error }, "error");
        preview = absoluteLinks(redact(p.data));
        link = p.link;
      } catch (e) {
        return finish(errorPayload(e), "error");
      }
    }
    const { confirm: _c, ...rest } = args;
    void _c;
    return finish(
      {
        error: "Not deleted yet. Show the user what would be deleted, ask, then call again with confirm: true.",
        wouldDelete: preview ?? { arguments: redact(rest) },
        ...(link ? { link: absolute(link) } : {}),
      },
      "denied",
    );
  }

  try {
    const res = await t.handler(args as never);
    const payload: Record<string, unknown> = { ...(res.error ? { error: res.error } : {}), data: absoluteLinks(redact(res.data)) };
    if (res.link) payload.link = absolute(res.link);
    if (!res.error && res.activity) await logActivity(scrubSecrets(res.activity, secrets));
    return finish(payload, res.error ? "error" : "ok", res.usage);
  } catch (e) {
    return finish(errorPayload(e), "error");
  }
}

const errorPayload = (e: unknown): Record<string, unknown> =>
  e instanceof RefError && e.candidates.length ? { error: shortError(e), data: { candidates: e.candidates } } : { error: shortError(e) };

const absolute = (link: string) => (link.startsWith("http") ? link : `${appUrl()}${link}`);

/** Makes every nested `link: "/..."` absolute, so list items carry their own deep link (VITA-107). */
const absoluteLinks = (value: unknown) => absolutizeLinks(value, appUrl());

async function logActivity(text: string) {
  try {
    await db.insert(activity).values({ text: text.slice(0, 300), actor: "claude_mcp" });
  } catch {}
}

function register(server: McpServer, t: ToolDef) {
  server.registerTool(
    t.name,
    {
      description: t.description,
      inputSchema: inputShape(t),
      annotations: { readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive },
    },
    async (args: Record<string, unknown>) => {
      const { payload, isError } = await runTool(t, args ?? {});
      return text(payload, isError);
    },
  );
}

function text(obj: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }], isError };
}

async function log(
  tool: string,
  args: unknown,
  status: "ok" | "error" | "denied",
  secrets: string[],
  usage?: ToolResult["usage"],
) {
  try {
    await db.insert(mcpCalls).values({
      tool,
      argsSummary: summarizeArgs(args, secrets),
      resultStatus: status,
      ...(usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: usage.costUsd } : {}),
    });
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
