// Owned by "6 · Assistant & MCP". Settings › Claude and MCP (VITA-113): endpoint, token, client
// config and the tool list (was the MCP card on the Assistant page).
import { McpCard } from "@/components/assistant/McpCard";
import { mcpCardProps } from "@/server/assistant/mcp-card";

export async function McpSection() {
  const p = await mcpCardProps();
  return <McpCard {...p} title="Connection" />;
}
