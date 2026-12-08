// Owned by milestone "3 · News & urgent". Overview tile (design: Main.dc.html, News tile).
// M: big count + counts. L: + "Top 3 now". XL: + items by category bars.
import type { WidgetDef, WidgetProps } from "./types";
import { Chip, ScoreBadge, Tile } from "@/components/ui/primitives";
import { ScrollArea } from "@/components/ui/layout";
import { MiniBars } from "@/components/ui/charts";
import { getNewsStats, getTopNews } from "@/server/news/queries";
import { formatTime } from "@/app/(app)/news/format";

const CAT_COLORS: Record<string, string> = { tech: "#EDEBE6", world: "#8F8D87", research: "#5E5D59", yc: "#F08A6E" };
const CAT_SHORT: Record<string, string> = { tech: "Tech", world: "World", research: "Res.", yc: "YC" };

async function NewsTile({ size }: WidgetProps) {
  const showTop = size !== "M";
  const [stats, top] = await Promise.all([getNewsStats(), showTop ? getTopNews(10) : Promise.resolve([])]);
  const topRows = await Promise.all(top.map(async (t) => ({ ...t, time: await formatTime(t.publishedAt) })));
  return (
    <Tile href="/news" aria-label={`News & urgent: ${stats.urgent} urgent, ${stats.newToday} new today`}>
      <div className="flex items-center justify-between">
        <span className="lbl">News &amp; urgent</span>
        {stats.urgent > 0 ? <Chip tone="accent">{stats.urgent} urgent</Chip> : <Chip tone="muted">nothing urgent</Chip>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex flex-col gap-1.5">
          <span className="big text-[64px]">{stats.newToday}</span>
          <span className="text-muted text-[13px]">
            new today
            <br />
            {stats.important} important
          </span>
        </div>
        {showTop && (
          <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="lbl">Top 3 now</span>
              {topRows.length > 3 && <span className="text-faint font-mono text-[10px]">scroll ↓</span>}
            </div>
            {topRows.length ? (
              <ScrollArea maxHeight={132} label="Top news" className="flex flex-col gap-1.5">
                {topRows.map((n) => (
                  <div key={n.id} className="bg-inner flex shrink-0 items-center gap-3.5 rounded-[14px] px-3 py-2.5">
                    <ScoreBadge score={n.score ?? 0} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px]">{n.title}</span>
                      <span className="text-muted font-mono text-[10px]">
                        {n.source} · {n.time}
                      </span>
                    </span>
                  </div>
                ))}
              </ScrollArea>
            ) : (
              <span className="text-muted text-[13px]">No scored items yet.</span>
            )}
          </div>
        )}
        {size === "XL" && (
          <MiniBars
            bars={stats.byCategory.map((c) => ({ label: CAT_SHORT[c.category], value: c.count, color: CAT_COLORS[c.category] }))}
          />
        )}
      </div>
    </Tile>
  );
}

export const newsWidget: WidgetDef = {
  id: "news",
  module: "news",
  title: "News & urgent",
  description: "Urgent items, top 3 now and today's feed by category.",
  sizes: ["M", "L", "XL"],
  needs: "RSS sources (defaults included); an Anthropic API key for urgency scores.",
  component: (p) => <NewsTile {...p} />,
};
