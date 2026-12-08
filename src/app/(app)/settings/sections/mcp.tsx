// Owned by "6 · Assistant & MCP". Settings › Claude & MCP (VITA-113).
import { McpCard } from "@/components/assistant/McpCard";
import { mcpCardProps } from "@/server/assistant/mcp-card";

export async function McpSection() {
  const p = await mcpCardProps();
  return <McpCard {...p} tools={undefined} title="Claude & MCP" />;
}
