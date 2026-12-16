// MCP endpoint (streamable HTTP, stateless, bearer token). Not session-authenticated.
// Claude Desktop config: see README "Claude Desktop" and Settings › Claude and MCP.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMcpServer, resolveMcpCaller } from "@/mcp/server";
import { recordMcpClient } from "@/server/assistant/mcp";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  // The owner's token, or an agent's own token (scoped to that agent's projects, dispatch v2).
  const caller = await resolveMcpCaller(req.headers.get("authorization"));
  if (!caller) {
    return Response.json(
      { error: "Invalid or missing MCP token. Send 'Authorization: Bearer <token>' (Settings › Claude and MCP)." },
      { status: 401 },
    );
  }
  if (req.method === "POST" && caller.kind === "owner") await noteClient(req.clone());
  const server = await buildMcpServer(caller);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

/** Remembers which client connected (for the "Connected · Claude Desktop" chip). */
async function noteClient(req: Request) {
  try {
    const body = await req.json();
    const msgs = Array.isArray(body) ? body : [body];
    const init = msgs.find((m) => m?.method === "initialize");
    if (init) await recordMcpClient(init.params?.clientInfo ?? {});
  } catch {}
}

export { handle as GET, handle as POST, handle as DELETE };
