import "server-only";
// MCP card (VITA-104/113): endpoint, token status, rotate (UI only), tool chips, config snippet.
import { desc, isNull } from "drizzle-orm";
import { db } from "@/db";
import { mcpCalls, mcpTokens } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { exposedTools, rotateMcpToken } from "@/mcp/server";

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const mcpEndpoint = () => `${appUrl()}/mcp`;

export async function hasActiveMcpToken() {
  const [row] = await db.select({ id: mcpTokens.id }).from(mcpTokens).where(isNull(mcpTokens.revokedAt)).limit(1);
  return !!row;
}

export type McpClientInfo = { name: string; version?: string; at: string };

/** Remembered from the last `initialize` request (see src/app/mcp/route.ts). */
export async function recordMcpClient(info: { name?: string; version?: string }) {
  if (!info?.name) return;
  await setSetting("mcp.lastClient", { name: String(info.name).slice(0, 60), version: info.version ? String(info.version).slice(0, 30) : undefined, at: new Date().toISOString() });
}

export function clientLabel(name?: string) {
  if (!name) return "Claude";
  const n = name.toLowerCase();
  if (n.includes("claude-ai") || n.includes("desktop") || n === "claude") return "Claude Desktop";
  if (n.includes("claude-code")) return "Claude Code";
  if (n.includes("mcp-remote")) return "Claude Desktop";
  return name;
}

export async function getMcpStatus() {
  const [tok] = await db
    .select({ createdAt: mcpTokens.createdAt })
    .from(mcpTokens)
    .where(isNull(mcpTokens.revokedAt))
    .orderBy(desc(mcpTokens.createdAt))
    .limit(1);
  const [last] = await db.select({ at: mcpCalls.createdAt }).from(mcpCalls).orderBy(desc(mcpCalls.createdAt)).limit(1);
  const client = await getSetting<McpClientInfo | null>("mcp.lastClient", null);
  const recent = !!last && Date.now() - last.at.getTime() < 24 * 3600 * 1000;
  const tools = await exposedTools();
  return {
    endpoint: mcpEndpoint(),
    token: tok ? { status: "set" as const, createdAt: tok.createdAt.toISOString() } : { status: "not set" as const },
    connected: recent && !!tok,
    client: client ? { ...client, label: clientLabel(client.name) } : null,
    lastCallAt: last?.at.toISOString() ?? null,
    tools: tools.map((t) => ({ name: t.tool.name, module: t.module, description: t.tool.description, destructive: !!t.tool.destructive })),
  };
}

/** Claude Desktop config (claude_desktop_config.json) using the mcp-remote bridge. */
export function desktopConfig(token?: string) {
  const args = ["-y", "mcp-remote", mcpEndpoint(), "--header", "Authorization:${AUTH_HEADER}"].map((a) => JSON.stringify(a)).join(", ");
  return [
    "{",
    '  "mcpServers": {',
    '    "command-center": {',
    '      "command": "npx",',
    `      "args": [${args}],`,
    `      "env": { "AUTH_HEADER": ${JSON.stringify(`Bearer ${token ?? "<your MCP token>"}`)} }`,
    "    }",
    "  }",
    "}",
  ].join("\n");
}

/** Claude Code one-liner (native streamable HTTP). */
export function claudeCodeCommand(token?: string) {
  return `claude mcp add --transport http command-center ${mcpEndpoint()} --header "Authorization: Bearer ${token ?? "<your MCP token>"}"`;
}

/** UI only. Revokes the old token at once and returns the new one (shown once). */
export async function rotateToken(): Promise<string> {
  return rotateMcpToken();
}
