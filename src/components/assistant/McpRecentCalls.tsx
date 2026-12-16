// Owned by "6 · Assistant & MCP". Settings › Claude and MCP › Recent calls: what Claude did via
// MCP today (was the Assistant widget on the overview, which only showed this and linked here).
// Server component: times are rendered once on the server, so there is no hydration drift.
import { Card, Chip } from "@/components/ui/primitives";
import { TileTitle } from "@/components/ui/tile";
import { getAssistantStats, listMcpCalls } from "@/server/assistant/stats";

function ago(iso: string) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

export async function McpRecentCalls() {
  const [stats, calls] = await Promise.all([getAssistantStats(), listMcpCalls(8)]);
  const n = stats.mcpCallsToday;
  return (
    <Card id="mcp-activity" aria-label="Recent calls" className="scroll-mt-6 gap-3">
      <div className="flex items-center justify-between gap-3">
        <TileTitle>Recent calls</TileTitle>
        <Chip tone={n ? "ok" : "muted"}>{n === 1 ? "1 call today" : `${n} calls today`}</Chip>
      </div>
      {calls.length === 0 ? (
        <p className="text-muted m-0 text-[13px]">
          No calls from Claude yet. Copy the client config above into Claude Desktop or Claude Code.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Last calls from Claude" translate="no">
          {calls.map((c) => (
            <li key={c.id} className="relative flex items-baseline justify-between gap-3 text-[13px]">
              <span
                className={
                  c.status === "ok" ? "text-blue min-w-0 truncate font-mono" : "text-bad min-w-0 truncate font-mono"
                }
                title={c.status === "ok" ? (c.args ? `${c.tool}: ${c.args}` : c.tool) : `${c.tool} failed`}
              >
                {c.tool}
                {c.status !== "ok" && <span className="sr-only"> (failed)</span>}
              </span>
              <span className="text-muted num shrink-0 font-mono text-[12px]">{ago(c.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
