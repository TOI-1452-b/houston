// Owned by milestone "6 · Assistant & MCP". S: MCP calls today + last call. M: plus recent calls.
import { Chip, Tile } from "@/components/ui/primitives";
import { getAssistantStats, listMcpCalls } from "@/server/assistant/stats";
import type { WidgetDef } from "./types";

function ago(iso: string) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

const isRecent = (iso: string | undefined) => !!iso && Date.now() - Date.parse(iso) < 24 * 3600e3;

async function AssistantTile({ size }: { size: "S" | "M" | "L" | "XL" }) {
  const stats = await getAssistantStats();
  const recent = size === "S" ? [] : await listMcpCalls(3);
  const connected = isRecent(stats.lastCall?.at);
  return (
    <Tile href="/assistant" className="h-full" aria-label={`Assistant: ${stats.mcpCallsToday} MCP calls today`}>
      <div className="flex items-center justify-between gap-2">
        <span className="lbl">Assistant</span>
        {size !== "S" && (
          <Chip tone={connected ? "ok" : "muted"} dot>
            {connected ? "MCP connected" : "MCP idle"}
          </Chip>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <span className="big text-[56px]">{stats.mcpCallsToday}</span>
        <span className="text-muted text-[13px]">MCP calls today</span>
      </div>
      {size === "S" ? (
        <span className="text-muted mt-auto truncate font-mono text-[11px]">
          {stats.lastCall ? `Last: ${stats.lastCall.tool} · ${ago(stats.lastCall.at)}` : "No calls yet"}
        </span>
      ) : (
        <ul className="m-0 mt-auto flex list-none flex-col gap-1.5 p-0">
          {recent.length === 0 && <li className="text-muted text-[13px]">Connect Claude Desktop in Settings › Claude & MCP.</li>}
          {recent.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 font-mono text-[11px]">
              <span className={c.status === "ok" ? "text-text-soft truncate" : "text-accent truncate"}>{c.tool}</span>
              <span className="text-muted shrink-0">{ago(c.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

export const assistantWidget: WidgetDef = {
  id: "assistant",
  module: "assistant",
  title: "Assistant",
  description: "What Claude did via MCP today.",
  sizes: ["S", "M"],
  needs: "Claude Desktop connected via MCP",
  component: (p) => <AssistantTile size={p.size} />,
};
