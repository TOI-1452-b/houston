import "server-only";
// Props for the shared McpCard (Assistant page + Settings › Claude and MCP).
import type { McpCardProps } from "@/components/assistant/McpCard";
import { claudeCodeCommand, desktopConfig, getMcpStatus } from "./mcp";

export async function mcpCardProps(): Promise<McpCardProps> {
  const st = await getMcpStatus();
  return {
    endpoint: st.endpoint,
    tokenSet: st.token.status === "set",
    tokenCreatedAt: st.token.status === "set" ? st.token.createdAt : null,
    connected: st.connected,
    clientLabel: st.client?.label ?? null,
    tools: st.tools.map((t) => ({ name: t.name, module: t.module, description: t.description })),
    desktopTemplate: desktopConfig(),
    claudeCodeTemplate: claudeCodeCommand(),
  };
}
