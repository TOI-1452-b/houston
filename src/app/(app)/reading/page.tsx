// Owned by milestone "5 · Reading" (VITA-100, 101, 102, 111, 115, 116). Design: docs/design/project/Reader.dc.html.
import Link from "next/link";
import { Pin } from "lucide-react";
import { Shell } from "@/components/shell/Shell";
import { CardRow, Page, PageTitle, ScrollArea } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { getDatePrefs } from "@/lib/date-prefs";
import { requireModule } from "@/server/guards";
import { getBook, listBooks, listHighlights, readingStats, goalStatus, type ReadingStats } from "@/server/reading/books";
import { maxUploadBytes } from "@/server/reading/upload";
import { berlinTime } from "@/server/reading/time";
import { UploadButton } from "@/components/reading/UploadButton";
import { ReaderSection } from "@/components/reading/ReaderSection";
import { GoalCard } from "@/components/reading/GoalCard";
import { HighlightList } from "@/components/reading/HighlightList";
import { ReadingHeatmap } from "@/components/reading/ReadingHeatmap";
import { LoadMoreList } from "@/components/ui/LoadMoreList";

export default async function ReadingPage({ searchParams }: PageProps<"/reading">) {
  await requireModule("reading");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const [library, stats, maxBytes, prefs] = await Promise.all([listBooks(), readingStats(), maxUploadBytes(), getDatePrefs()]);

  const wanted = Number(one(sp.book));
  const current = (wanted && (await getBook(wanted))) || stats.pinned || library[0] || null;
  const [goal, hl] = current ? await Promise.all([goalStatus(current.id), listHighlights(current.id)]) : [null, []];
  const pageParam = Number(one(sp.page));
  const initialPage = pageParam > 0 ? pageParam : (current?.page ?? 1);
  const year = stats.year;

  return (
    <Shell crumbs={[{ label: "Reading" }]}>
      <Page>
        <PageTitle
          title="Reading"
          summary={summary(stats)}
          actions={<UploadButton maxMb={Math.round(maxBytes / 1024 / 1024)} />}
        />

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
                finished={current.finished}
                pinned={current.pinned}
                next={stats.nextBook && stats.nextBook.id !== current.id ? stats.nextBook : null}
              />
            ) : (
              <div className="flex flex-col gap-2">
                <h2 className="lbl text-text m-0">Reading goal</h2>
                <span className="text-muted text-[13px]">Upload a PDF to set a goal for it.</span>
              </div>
            )}
            <ReadingHeatmap days={stats.heatmap} prefs={prefs} />

            <section aria-labelledby="library-h" className="flex flex-col">
              <div className="flex items-baseline justify-between gap-3 pb-3">
                <h2 id="library-h" className="lbl text-text m-0">
                  Library
                </h2>
                {stats.finishedThisYear > 0 && (
                  <span className="text-muted text-xs">
                    <span className="num font-mono">{stats.finishedThisYear}</span> finished in {year}
                  </span>
                )}
              </div>
              {library.length ? (
                <ScrollArea maxHeight={240} label="Library">
                  <LoadMoreList
                    items={library.map((b) => {
                      const active = b.id === current?.id;
                      return (
                        <li key={b.id} className="border-line border-t">
                          <Link
                            href={`/reading?book=${b.id}`}
                            aria-current={active ? "true" : undefined}
                            title={b.title}
                            className={`hover:bg-card-hover rounded-inner -mx-2 flex flex-col gap-1.5 border-l-2 px-2 py-3 no-underline transition-colors duration-150 ${active ? "bg-card-hover border-accent" : "border-transparent"}`}
                          >
                            <span className="flex items-baseline justify-between gap-3">
                              <span className={`flex min-w-0 items-baseline gap-2 text-sm ${b.finished ? "text-muted" : "text-text"}`}>
                                {b.pinned && <Pin size={12} className="text-accent-text shrink-0 translate-y-px" role="img" aria-label="Pinned" />}
                                <span className="line-clamp-2 min-w-0">{b.title}</span>
                              </span>
                              <span className="text-muted shrink-0 text-xs">
                                {b.finished ? "Finished" : b.textStatus === "pending" ? "Processing…" : <span className="num font-mono">{b.percent}%</span>}
                              </span>
                            </span>
                            <span className="bg-line block h-1 overflow-hidden rounded-full">
                              <span className={`block h-1 ${b.finished ? "bg-muted" : "bg-text-soft"}`} style={{ width: `${b.percent}%` }} />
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
            </section>

            {current && (
              <section aria-labelledby="highlights-h" className="flex flex-col">
                <h2 id="highlights-h" className="lbl text-text m-0 pb-3">
                  Highlights
                </h2>
                <HighlightList bookId={current.id} items={hl.map((h) => ({ id: h.id, page: h.page, text: h.text }))} />
              </section>
            )}
          </Card>
        </CardRow>
      </Page>
    </Shell>
  );
}

/**
 * One line under the title instead of four stat cards (ux-rules 2.4). Uses the same numbers as the
 * goal panel, the reader ("page x / y") and the overview tile, so they never disagree.
 */
function summary(s: ReadingStats) {
  const b = s.pinned;
  const streak = s.streak > 0 ? `${s.streak}-day streak` : null;
  const book = !b
    ? "Pin a book to see your progress"
    : b.finished
      ? `Pinned: ${b.title}, finished`
      : b.pages
        ? `Pinned: ${b.title}, page ${b.page} of ${b.pages} (${b.percent}%)`
        : `Pinned: ${b.title}, page ${b.page}`;
  return [book, streak].filter(Boolean).join(", ");
}
