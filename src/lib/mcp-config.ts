/** Claude Desktop config snippet for the remote MCP endpoint (bridged with mcp-remote). */
export function claudeDesktopConfig(endpoint: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        "command-center": {
          command: "npx",
          args: ["-y", "mcp-remote", endpoint, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}
