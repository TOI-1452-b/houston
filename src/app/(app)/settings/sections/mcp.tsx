// Owned by "6 · Assistant & MCP". Settings › Claude and MCP (VITA-113): endpoint, token, client
// config, the tool list (was the MCP card on the Assistant page) and the recent calls (was the
// Assistant widget on the overview).
import { McpCard } from "@/components/assistant/McpCard";
import { McpRecentCalls } from "@/components/assistant/McpRecentCalls";
import { mcpCardProps } from "@/server/assistant/mcp-card";

export async function McpSection() {
  const p = await mcpCardProps();
  return (
    <>
      <McpCard {...p} title="Connection" />
      <McpRecentCalls />
    </>
  );
}
