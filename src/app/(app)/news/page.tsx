// Owned by milestone "3 · News & urgent" (VITA-94, VITA-95, VITA-96, VITA-108, VITA-109, VITA-144).
// Design: docs/design/project/News.dc.html. UX rules: docs/design/ux-rules.md.
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Shell } from "@/components/shell/Shell";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { CardRow, Page, PageTitle, ScrollArea } from "@/components/ui/layout";
import { Card, CardHeader, Chip, EmptyState, ProgressBar } from "@/components/ui/primitives";
import { metaLine } from "@/components/ui/text";
import { Feed } from "@/components/news/Feed";
import { UrgentList } from "@/components/news/UrgentList";
import { taskHref } from "@/components/news/links";
import { LinkedItemActions } from "@/components/news/LinkedItemActions";
import { RefreshButton, RescoreButton } from "@/components/news/RefreshButton";
import { requireModule } from "@/server/guards";
import { CATEGORY_LABEL, getNewsItem, getNewsStats, getUrgent, listNews, listProjectsForPicker } from "@/server/news/queries";
import { getUrgencySettings, type Category } from "@/server/news/config";
import { IMPORTANT_MIN } from "@/server/news/scoring-core";
import { scoringStatus } from "@/server/news/scoring";
import { formatTime, toFeedRow } from "./format";

const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];
const link = "text-text-soft hover:text-text text-[13px] underline-offset-2 hover:underline";

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ item?: string; cat?: string }> }) {
  await requireModule("news");
  const { item: itemParam, cat } = await searchParams;
  const category: "all" | Category = CATEGORIES.includes(cat as Category) ? (cat as Category) : "all";
  const [stats, urgent, feed, projects, scoring, linked, urgency] = await Promise.all([
    getNewsStats(),
    getUrgent(),
    listNews({ limit: 30, category: category === "all" ? undefined : category }),
    listProjectsForPicker(),
    scoringStatus(),
    Number(itemParam) ? getNewsItem(Number(itemParam)) : Promise.resolve(null),
    getUrgencySettings(),
  ]);
  const [urgentRows, feedRows, linkedRow] = await Promise.all([
    Promise.all(urgent.map(toFeedRow)),
    Promise.all(feed.items.map(toFeedRow)),
    linked ? toFeedRow(linked) : Promise.resolve(null),
  ]);
  // `?item=` for an item that is gone (deleted after 30 days, or a wrong id).
  const missingItem = !!itemParam && !linked;
  const threshold = urgency.threshold;
  const hasSample = urgentRows.some((r) => r.sample) || feedRows.some((r) => r.sample);

  const active = stats.bySource.filter((s) => s.count > 0);
  const quiet = stats.bySource.filter((s) => s.count === 0);
  const maxSource = Math.max(1, ...active.map((s) => s.count));

  const updated = stats.lastFetchedAt ? await formatTime(stats.lastFetchedAt) : null;
  const nextMin = stats.nextFetchAt ? minutesUntil(stats.nextFetchAt) : null;
  const statusLine = [
    updated ? `Updated ${updated}` : "Not fetched yet",
    nextMin != null ? (nextMin <= 0 ? "next fetch is due now" : `next fetch in ${nextMin} min`) : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Shell crumbs={[{ label: "News" }]}>
      <Page>
        <PageTitle
          title="News"
          summary={statusLine}
          actions={
            <>
              {hasSample && (
                <Chip tone="muted" className="mr-1">
                  Sample data
                </Chip>
              )}
              <RescoreButton />
              <RefreshButton />
            </>
          }
        />

        {linked && (
          <Card aria-label="Linked item" className="gap-2">
            <CardHeader
              title="Linked item"
              right={
                <Link href="/news" className={link}>
                  Close
                </Link>
              }
            />
            {linked.url ? (
              <a href={linked.url} target="_blank" rel="noreferrer" className="text-[17px] leading-[1.4] font-medium tracking-[-0.02em] no-underline hover:underline">
                {linked.title}
              </a>
            ) : (
              <span className="text-[17px] leading-[1.4] font-medium tracking-[-0.02em]">{linked.title}</span>
            )}
            {(linked.oneLineSummary || linked.summary) && (
              <span className="text-muted text-[13px]">{linked.oneLineSummary || linked.summary}</span>
            )}
            {linked.reason && linked.reason !== "not scored" && <span className="text-text-soft text-[13px]">{linked.reason}</span>}
            <span className="text-muted text-xs">
              {metaLine(linked.source, linked.score != null && linked.reason !== "not scored" ? `Score ${linked.score}, ${linked.tier}` : "Not scored yet")}
            </span>
            {(linked.dismissedAt || linked.tasks.length > 0) && (
              <span className="text-muted flex flex-wrap gap-x-1 text-xs">
                {linked.dismissedAt && <span>Dismissed{linked.tasks.length ? "," : ""}</span>}
                {linked.tasks.map((t, i) => (
                  <Link key={t.id} href={taskHref(t.id, t.projectId)} className="text-text-soft underline-offset-2 hover:underline">
                    Task “{t.title}”{i < linked.tasks.length - 1 ? "," : ""}
                  </Link>
                ))}
              </span>
            )}
            {linkedRow && <LinkedItemActions item={linkedRow} dismissed={!!linked.dismissedAt} projects={projects} />}
          </Card>
        )}

        {missingItem && (
          <Card aria-label="Linked item" className="gap-2">
            <CardHeader
              title="Linked item"
              right={
                <Link href="/news" className={link}>
                  Close
                </Link>
              }
            />
            <span className="text-muted text-[13px]">This item no longer exists. News items are deleted after 30 days.</span>
          </Card>
        )}

        <Card aria-label="Urgent">
          <CardHeader
            className="pb-1"
            title={
              urgentRows.length ? (
                <>
                  Urgent <span className="num text-accent-text font-mono">{urgentRows.length}</span>
                </>
              ) : (
                "Urgent"
              )
            }
            right={
              <SettingsLink to="news.rules" className={link}>
                Edit rules
              </SettingsLink>
            }
          />
          <p className="text-muted m-0 pb-4 text-[13px] leading-snug">
            Score {threshold} or more in the last 48 hours: needs you soon.
            {threshold > IMPORTANT_MIN && ` Items scoring ${IMPORTANT_MIN}–${threshold - 1} are marked important in the feed.`}
            {!scoring.enabled && urgentRows.length > 0 && (
              <>
                {" "}
                <span className="text-text-soft">
                  AI scoring is off, so new items aren&apos;t scored{scoring.queued ? ` (${scoring.queued} waiting)` : ""}.
                </span>{" "}
                <SettingsLink to="email.anthropic" className={link}>
                  Add API key
                </SettingsLink>
              </>
            )}
          </p>
          {urgentRows.length ? (
            <UrgentList items={urgentRows} projects={projects} />
          ) : (
            <EmptyState
              className="border-line border-t"
              text={
                scoring.enabled
                  ? scoring.queued
                    ? `Nothing urgent yet. ${scoring.queued} new items are waiting to be scored.`
                    : "Nothing urgent right now."
                  : "Urgency scoring is off. Add an Anthropic API key to score new items."
              }
              action={
                scoring.enabled ? undefined : (
                  <SettingsLink to="email.anthropic" className={link}>
                    Add API key
                  </SettingsLink>
                )
              }
            />
          )}
        </Card>

        <CardRow>
          <Card aria-label="Feed" className="min-w-0 flex-[3_1_560px]">
            <Feed key={category} category={category} initial={feedRows} initialCursor={feed.nextCursor} />
          </Card>
          <Card as="aside" aria-label="Today by source" className="flex-[1_1_260px] gap-3.5">
            <CardHeader
              title="Today by source"
              className="border-line border-b pb-3"
              right={
                stats.failingSources ? (
                  <SettingsLink to="news.sources" title="Open sources to see the errors">
                    <Chip tone="accent">{stats.failingSources} failing</Chip>
                  </SettingsLink>
                ) : undefined
              }
            />
            {stats.bySource.length === 0 ? (
              <EmptyState
                text="No sources yet."
                action={
                  <SettingsLink to="news.sources" className={link}>
                    Add a source
                  </SettingsLink>
                }
              />
            ) : (
              <ScrollArea maxHeight={300} label="Items today by source" className="flex flex-col gap-3.5">
                {active.length ? (
                  active.map((s) => (
                    <div key={s.sourceId} className="flex flex-col gap-1.5">
                      <div className="flex justify-between gap-3">
                        <span className="truncate text-[13px]" title={s.name}>
                          {s.name}
                        </span>
                        <span className="num font-mono text-xs">{s.count}</span>
                      </div>
                      <ProgressBar value={(s.count / maxSource) * 100} className="flex-none" />
                    </div>
                  ))
                ) : (
                  <p className="text-muted m-0 text-[13px]">Nothing new today yet.</p>
                )}
                {quiet.length > 0 && (
                  <details className="group text-[13px]">
                    <summary className="text-muted hover:text-text rounded-chip flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                      <span>Quiet sources</span>
                      <span className="flex items-center gap-2">
                        <span className="num font-mono text-xs">{quiet.length}</span>
                        <ChevronRight size={14} aria-hidden className="transition-transform duration-150 ease-out group-open:rotate-90" />
                      </span>
                    </summary>
                    <ul className="text-muted m-0 flex list-none flex-col gap-1.5 p-0 pt-2.5">
                      {quiet.map((s) => (
                        <li key={s.sourceId} className="truncate" title={s.name}>
                          {s.name}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </ScrollArea>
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
