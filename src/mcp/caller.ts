// Who is calling the MCP server (dispatch v2 caller identity). The owner's token = "owner" (every
// tool, unscoped). An agent's own token (Settings › Hermes agents › MCP token) = "agent X": tools are
// limited and scoped by src/server/agents/scope.ts. Tool handlers read the caller with currentCaller().
import { AsyncLocalStorage } from "node:async_hooks";

export type McpCaller = { kind: "owner" } | { kind: "agent"; agent: string };

const store = new AsyncLocalStorage<McpCaller>();

export const OWNER: McpCaller = { kind: "owner" };

/** Runs `fn` with `caller` as the current MCP caller. */
export function withCaller<T>(caller: McpCaller, fn: () => T): T {
  return store.run(caller, fn);
}

/** The current MCP caller; outside an MCP call (UI, worker, tests) it is the owner. */
export function currentCaller(): McpCaller {
  return store.getStore() ?? OWNER;
}

/** The calling agent's name, or null for the owner. */
export function callingAgent(): string | null {
  const c = currentCaller();
  return c.kind === "agent" ? c.agent : null;
}
