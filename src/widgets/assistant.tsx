// Owned by milestone "6 · Assistant & MCP" (VITA-141 presentation). S: MCP calls today + last call. M: + connection badge and the last 3 calls.
import { Chip } from "@/components/ui/primitives";
import { Tile } from "@/components/ui/tile";
import { getAssistantStats, listMcpCalls } from "@/server/assistant/stats";
import type { WidgetDef } from "./types";
import { settingsHref } from "@/lib/settings-sections";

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
  const last = stats.lastCall;
  return (
    <Tile
      href={settingsHref("mcp")}
      className="h-full"
      title="Assistant"
      aria-label={`Assistant: ${stats.mcpCallsToday} calls from Claude today`}
      badge={
        size !== "S" ? (
          <Chip tone={connected ? "ok" : "muted"} dot>
            {connected ? "Active today" : "Idle"}
          </Chip>
        ) : undefined
      }
      value={stats.mcpCallsToday}
      unit={stats.mcpCallsToday === 1 ? "call today" : "calls today"}
      line={
        size === "S"
          ? last
            ? `Last call from Claude ${ago(last.at)}`
            : "No calls from Claude yet"
          : "From Claude via MCP"
      }
    >
      {size === "S" ? (
        last && (
          <span className="mt-auto min-w-0 font-mono text-[12px] break-all" title={last.tool}>
            {last.tool}
          </span>
        )
      ) : (
        <ul className="m-0 mt-auto flex list-none flex-col gap-1.5 p-0" aria-label="Last calls">
          {recent.length === 0 && (
            <li className="text-muted text-[13px]">Connect Claude Desktop in Settings › Claude & MCP.</li>
          )}
          {recent.map((c) => (
            <li key={c.id} className="flex items-baseline justify-between gap-3 text-[12px]">
              <span
                className={
                  c.status === "ok"
                    ? "text-text-soft min-w-0 truncate font-mono"
                    : "text-accent min-w-0 truncate font-mono"
                }
                title={c.status === "ok" ? c.tool : `${c.tool} failed`}
              >
                {c.tool}
              </span>
              <span className="text-muted num shrink-0">{ago(c.at)}</span>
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
