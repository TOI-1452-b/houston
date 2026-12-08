// Owned by milestone "5 · Reading" (VITA-100, 101, 102, 111, 115, 116). Design: docs/design/project/Reader.dc.html.
import Link from "next/link";
import { Shell } from "@/components/shell/Shell";
import { CardRow, Page, PageTitle, ScrollArea } from "@/components/ui/layout";
import { Card, EmptyState, KpiCard, KpiRow } from "@/components/ui/primitives";
import { Heatmap } from "@/components/ui/charts";
import { requireModule } from "@/server/guards";
import { getBook, listBooks, listHighlights, readingStats, goalStatus } from "@/server/reading/books";
import { maxUploadBytes } from "@/server/reading/upload";
import { berlinTime } from "@/server/reading/time";
import { UploadButton } from "@/components/reading/UploadButton";
import { ReaderSection } from "@/components/reading/ReaderSection";
import { GoalCard } from "@/components/reading/GoalCard";
import { HighlightList } from "@/components/reading/HighlightList";
import { LoadMoreList } from "@/components/ui/LoadMoreList";

export default async function ReadingPage({ searchParams }: PageProps<"/reading">) {
  await requireModule("reading");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const [library, stats, maxBytes] = await Promise.all([listBooks(), readingStats(), maxUploadBytes()]);

  const wanted = Number(one(sp.book));
  const current = (wanted && (await getBook(wanted))) || stats.pinned || library[0] || null;
  const [goal, hl] = current ? await Promise.all([goalStatus(current.id), listHighlights(current.id)]) : [null, []];
  const pageParam = Number(one(sp.page));
  const initialPage = pageParam > 0 ? pageParam : (current?.page ?? 1);
  const year = stats.year;

  return (
    <Shell crumbs={[{ label: "Reading" }]}>
      <Page>
        <PageTitle title="Reading" actions={<UploadButton maxMb={Math.round(maxBytes / 1024 / 1024)} />} />
        <KpiRow>
          <KpiCard label="Pinned book" value={stats.pinnedPercent === null ? "–" : `${stats.pinnedPercent}%`} />
          <KpiCard label="Needed per day" value={stats.neededPerDay === null ? "–" : fmt(stats.neededPerDay)} unit={stats.neededPerDay === null ? undefined : "pages"} />
          <KpiCard label="Streak" value={stats.streak} unit={stats.streak === 1 ? "day" : "days"} />
          <KpiCard label={`Finished ${year}`} value={stats.finishedThisYear} />
        </KpiRow>

        <CardRow>
          {current ? (
            <ReaderSection
              key={`${current.id}-${pageParam || ""}`}
              book={{ ...current, page1Available: !!current.coverUrl }}
              initialPage={initialPage}
              savedAt={current.positionSavedAt ? berlinTime(current.positionSavedAt) : null}
            />
          ) : (
            <Card className="flex-[3_1_540px]">
              <EmptyState text="Your library is empty. Upload a PDF to start reading." />
            </Card>
          )}

          <Card as="aside" aria-label="Goal and library" className="flex-[1_1_280px] gap-7">
            {current ? (
              <GoalCard
                key={`${current.id}-${goal?.mode ?? "none"}-${goal?.finishBy ?? goal?.pagesPerPeriod ?? ""}`}
                bookId={current.id}
                goal={goal}
                defaultDate={`${year}-12-31`}
              />
            ) : (
              <span className="lbl text-text">Reading goal</span>
            )}
            <div className="flex flex-col gap-2">
              <span className="lbl">Pages read, last 28 days</span>
              <Heatmap values={stats.heatmap.map((d) => d.pages)} label="Pages read, last 28 days" />
            </div>

            <div className="flex flex-col">
              <span className="lbl pb-3">Library</span>
              {library.length ? (
                <ScrollArea maxHeight={240} label="Library">
                  <LoadMoreList
                    items={library.map((b) => {
                      const color = b.finished ? "#6E6D68" : "#EDEBE6";
                      const active = b.id === current?.id;
                      return (
                        <li key={b.id} className="border-line border-t">
                          <Link
                            href={`/reading?book=${b.id}`}
                            aria-current={active ? "true" : undefined}
                            className="hover:bg-inner -mx-2 flex flex-col gap-1.5 rounded-xl px-2 py-3.5 no-underline transition-colors"
                          >
                            <span className="flex justify-between gap-3">
                              <span className="flex min-w-0 items-center gap-2 text-sm" style={{ color }}>
                                {b.pinned && <span className="bg-accent h-1.5 w-1.5 shrink-0 rounded-full" aria-label="Pinned" />}
                                <span className={active ? "truncate underline decoration-[#6E6D68] underline-offset-4" : "truncate"}>{b.title}</span>
                              </span>
                              <span className="text-muted font-mono text-[11px]">{b.textStatus === "pending" ? "…" : `${b.percent}%`}</span>
                            </span>
                            <span className="bg-line block h-1.5 rounded-[3px]">
                              <span className="block h-1.5 rounded-[3px]" style={{ width: `${b.percent}%`, background: color }} />
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  />
                </ScrollArea>
              ) : (
                <EmptyState text="No books yet." className="py-2" />
              )}
            </div>

            {current && (
              <div className="flex flex-col">
                <span className="lbl pb-3">Highlights</span>
                <HighlightList bookId={current.id} items={hl.map((h) => ({ id: h.id, page: h.page, text: h.text }))} />
              </div>
            )}
          </Card>
        </CardRow>
      </Page>
    </Shell>
  );
}

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
