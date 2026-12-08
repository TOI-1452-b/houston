// Owned by milestone "3 · News & urgent" (VITA-94, VITA-95, VITA-96, VITA-108, VITA-109). Design: docs/design/project/News.dc.html.
import Link from "next/link";
import { Shell } from "@/components/shell/Shell";
import { CardRow, Page, ScrollArea } from "@/components/ui/layout";
import { Card, CardHeader, EmptyState, KpiCard, KpiRow, ProgressBar } from "@/components/ui/primitives";
import { Feed } from "@/components/news/Feed";
import { UrgentList } from "@/components/news/UrgentList";
import { RefreshButton, RescoreButton } from "@/components/news/RefreshButton";
import { requireModule } from "@/server/guards";
import { getNewsItem, getNewsStats, getUrgent, listNews, listProjectsForPicker } from "@/server/news/queries";
import { scoringStatus } from "@/server/news/scoring";
import { formatTime, toFeedRow } from "./format";

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  await requireModule("news");
  const { item: itemParam } = await searchParams;
  const [stats, urgent, feed, projects, scoring, linked] = await Promise.all([
    getNewsStats(),
    getUrgent(),
    listNews({ limit: 30 }),
    listProjectsForPicker(),
    scoringStatus(),
    Number(itemParam) ? getNewsItem(Number(itemParam)) : Promise.resolve(null),
  ]);
  const [urgentRows, feedRows] = await Promise.all([Promise.all(urgent.map(toFeedRow)), Promise.all(feed.items.map(toFeedRow))]);
  const maxSource = Math.max(1, ...stats.bySource.map((s) => s.count));

  const updated = stats.lastFetchedAt ? await formatTime(stats.lastFetchedAt) : null;
  const nextMin = stats.nextFetchAt ? minutesUntil(stats.nextFetchAt) : null;
  const statusLine = [
    updated ? `Updated ${updated}` : "Not fetched yet",
    nextMin != null ? (nextMin <= 0 ? "next fetch due now" : `next fetch in ${nextMin} min`) : null,
    stats.failingSources ? `${stats.failingSources} source${stats.failingSources > 1 ? "s" : ""} failing` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Shell
      crumbs={[{ label: "News & urgent" }]}
      actions={
        <span className="flex items-center gap-4">
          <span className="text-muted hidden font-mono text-[11px] sm:inline">{statusLine}</span>
          <RescoreButton />
          <RefreshButton />
        </span>
      }
    >
      <Page>
        <span className="text-muted font-mono text-[11px] sm:hidden">{statusLine}</span>
        <KpiRow>
          <KpiCard label="Urgent" value={stats.urgent} accent />
          <KpiCard label="Important" value={stats.important} />
          <KpiCard label="New today" value={stats.newToday} />
          <KpiCard label="Sources" value={stats.sources} />
        </KpiRow>

        {linked && (
          <Card aria-label="Linked item" className="gap-2">
            <CardHeader title={`Item · ${linked.source} · ${linked.category}`} right={<Link href="/news" className="lbl hover:text-text">Close</Link>} />
            {linked.url ? (
              <a href={linked.url} target="_blank" rel="noreferrer" className="text-lg leading-[1.4]">
                {linked.title}
              </a>
            ) : (
              <span className="text-lg">{linked.title}</span>
            )}
            {(linked.oneLineSummary || linked.summary) && <span className="text-muted text-[13px]">{linked.oneLineSummary || linked.summary}</span>}
            <span className="text-muted font-mono text-[11px]">
              {linked.score != null ? `Score ${linked.score} · ${linked.tier}` : "Not scored yet"}
              {linked.matchedRule ? ` · rule “${linked.matchedRule}”` : ""}
              {linked.reason ? ` · ${linked.reason}` : ""}
              {linked.dismissedAt ? " · dismissed" : ""}
              {linked.tasks.length ? ` · ${linked.tasks.length} task${linked.tasks.length > 1 ? "s" : ""}` : ""}
            </span>
          </Card>
        )}

        <Card aria-label="Urgent">
          <CardHeader
            className="pb-3.5"
            title="Urgent · ranked by your rules"
            titleClassName="text-accent"
            right={
              <Link href="/assistant#urgency" className="lbl hover:text-text">
                Edit rules →
              </Link>
            }
          />
          {urgentRows.length ? (
            <UrgentList items={urgentRows} projects={projects} />
          ) : (
            <EmptyState
              text={
                scoring.enabled
                  ? scoring.queued
                    ? `Nothing urgent yet. ${scoring.queued} new items are waiting to be scored.`
                    : "Nothing urgent right now."
                  : "Urgency scoring is off. Add an Anthropic API key to score new items."
              }
              action={
                scoring.enabled ? undefined : (
                  <Link href="/settings#email" className="lbl hover:text-text">
                    Add API key →
                  </Link>
                )
              }
            />
          )}
        </Card>

        <CardRow>
          <Card aria-label="Feed" className="min-w-0 flex-[3_1_560px]">
            <Feed initial={feedRows} initialCursor={feed.nextCursor} />
          </Card>
          <Card as="aside" aria-label="By source" className="flex-[1_1_260px] gap-3.5">
            <CardHeader title="Today by source" className="border-line border-b py-3" />
            {stats.bySource.length ? (
              <ScrollArea maxHeight={300} label="Items today by source" className="flex flex-col gap-3.5">
                {stats.bySource.map((s) => (
                  <div key={s.sourceId} className="flex flex-col gap-1.5">
                    <div className="flex justify-between gap-3">
                      <span className="truncate text-[13px]">{s.name}</span>
                      <span className="font-mono text-xs">{s.count}</span>
                    </div>
                    <ProgressBar value={(s.count / maxSource) * 100} className="flex-none" />
                  </div>
                ))}
              </ScrollArea>
            ) : (
              <EmptyState
                text="No sources yet."
                action={
                  <Link href="/assistant#sources" className="lbl hover:text-text">
                    + RSS →
                  </Link>
                }
              />
            )}
          </Card>
        </CardRow>
      </Page>
    </Shell>
  );
}

function minutesUntil(d: Date) {
  return Math.max(0, Math.round((d.getTime() - new Date().getTime()) / 60_000));
}
