// MCP endpoint (streamable HTTP, stateless, bearer token). Not session-authenticated.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMcpServer, verifyMcpToken } from "@/mcp/server";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  if (!(await verifyMcpToken(req.headers.get("authorization")))) {
    return Response.json({ error: "Invalid or missing MCP token" }, { status: 401 });
  }
  const server = await buildMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export { handle as GET, handle as POST, handle as DELETE };
