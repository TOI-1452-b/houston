// Owned by milestone "3 · News & urgent". Overview tile (design: Main.dc.html, News tile; VITA-141).
// M: new today + urgent badge. L: + the top 3 of the last 48 h. XL: + today's items by category with values.
import type { WidgetDef, WidgetProps } from "./types";
import { Chip, ScoreBadge } from "@/components/ui/primitives";
import { Tile } from "@/components/ui/tile";
import { ClampText } from "@/components/ui/text";
import { getTopNews } from "@/server/news/queries";
import { newsStatsCached } from "@/server/overview";
import { formatTime } from "@/app/(app)/news/format";

const TOP = 3;

/** Seed titles carry a "Sample: " prefix; the overview marks sample data once instead (ux-rules 3.9). */
const clean = (t: string) => t.replace(/^Sample:\s*/i, "");

async function NewsTile({ size }: WidgetProps) {
  const showTop = size !== "M";
  const [stats, top] = await Promise.all([newsStatsCached(), showTop ? getTopNews(TOP) : Promise.resolve([])]);
  const topRows = await Promise.all(top.map(async (t) => ({ ...t, time: await formatTime(t.publishedAt) })));
  const others = stats.important;
  const sample = top.some((t) => /^Sample:/i.test(t.title));
  const cats = stats.byCategory.filter((c) => c.count > 0);
  const catMax = Math.max(1, ...cats.map((c) => c.count));
  return (
    <Tile
      href="/news"
      className="h-full"
      title="News & urgent"
      aria-label={`News: ${stats.newToday} new today, ${stats.urgent} urgent`}
      badge={
        stats.urgent > 0 ? <Chip tone="accent">{stats.urgent} urgent</Chip> : <Chip tone="ok">Nothing urgent</Chip>
      }
      value={stats.newToday}
      unit="new today"
      line={
        others > 0
          ? `${others} more marked important in the last 48 h`
          : "Nothing else marked important in the last 48 h"
      }
    >
      <div className="flex flex-wrap gap-6">
        {showTop && (
          <div className="flex min-w-0 flex-[2_1_260px] flex-col gap-2">
            <span className="text-muted flex items-baseline justify-between gap-3 text-[13px]">
              <span>
                {topRows.length >= TOP
                  ? "Top 3 by score"
                  : topRows.length === 0
                    ? "No scored items in the last 48 h yet."
                    : `Top ${topRows.length}: only ${topRows.length} scored in the last 48 h`}
              </span>
              {sample && <span className="text-faint shrink-0 text-[12px]">Sample data</span>}
            </span>
            {topRows.map((n) => (
              <div key={n.id} className="bg-inner rounded-inner flex items-center gap-3 px-3 py-2.5">
                <ScoreBadge score={n.score ?? 0} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <ClampText text={clean(n.title)} className="text-[13px] leading-snug" />
                  <span className="text-muted min-w-0 truncate text-[12px]" title={n.source ?? undefined}>
                    {n.source}, <span className="num font-mono">{n.time}</span>
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
        {size === "XL" && (
          <figure className="m-0 flex min-w-0 flex-[1_1_180px] flex-col gap-2">
            <figcaption className="text-muted text-[13px]">New today by category</figcaption>
            {cats.length === 0 && <span className="text-muted text-[13px]">Nothing new today yet.</span>}
            {cats.map((c) => (
              <div
                key={c.category}
                className="grid grid-cols-[80px_1fr_28px] items-center gap-2.5 text-[13px]"
                title={`${c.label}: ${c.count} new today`}
              >
                <span className="truncate">{c.label}</span>
                <span className="bg-line block h-1 overflow-hidden rounded-full">
                  <span
                    className="bg-text-soft block h-1"
                    style={{ width: `${(c.count / catMax) * 100}%` }}
                  />
                </span>
                <span className="num text-muted text-right font-mono">{c.count}</span>
              </div>
            ))}
          </figure>
        )}
      </div>
    </Tile>
  );
}

export const newsWidget: WidgetDef = {
  id: "news",
  module: "news",
  title: "News & urgent",
  description: "Urgent items, the top 3 right now and today's feed by category.",
  sizes: ["M", "L", "XL"],
  needs: "RSS sources (defaults included) and an Anthropic API key for urgency scores",
  component: (p) => <NewsTile {...p} />,
};
