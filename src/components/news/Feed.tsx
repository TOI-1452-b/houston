"use client";
// Feed card body (VITA-144): category chips stay on top (state in `?cat=`), the list scrolls inside
// (max 560 px), grouped by day with the clock time per row, loads more at the end.
import { useCallback, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { BookmarkCheck, BookmarkPlus } from "lucide-react";
import { ScrollArea } from "@/components/ui/layout";
import { FilterChips } from "@/components/ui/controls";
import { EmptyState, PillButton, ScoreBadge, Skeleton } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { loadFeedAction, saveToReadingAction } from "@/app/(app)/news/actions";
import type { FeedRow } from "@/app/(app)/news/format";
import type { Category } from "@/server/news/config";

export const FEED_TABS: { value: "all" | Category; label: string; title?: string }[] = [
  { value: "all", label: "All" },
  { value: "tech", label: "Tech" },
  { value: "yc", label: "Y Combinator" },
  { value: "world", label: "World" },
  { value: "research", label: "Research" },
];

/** Remount with `key={category}`: the server renders the first page of the selected category. */
export function Feed({
  category,
  initial,
  initialCursor,
}: {
  category: "all" | Category;
  initial: FeedRow[];
  initialCursor: string | null;
}) {
  const [rows, setRows] = useState(initial);
  const [cursor, setCursor] = useState(initialCursor);
  // Shown between a chip click and the server's new first page.
  const [switching, setSwitching] = useState(false);
  const [loadingMore, startMore] = useTransition();
  const busy = useRef(false);

  const more = useCallback(() => {
    if (!cursor || busy.current) return;
    busy.current = true;
    startMore(async () => {
      try {
        const page = await loadFeedAction({ category: category === "all" ? undefined : category, cursor });
        setRows((r) => [...r, ...page.items.filter((x) => !r.some((y) => y.id === x.id))]);
        setCursor(page.nextCursor);
      } finally {
        busy.current = false;
      }
    });
  }, [cursor, category]);

  const label = FEED_TABS.find((t) => t.value === category)?.label;

  return (
    <>
      <div className="border-line flex shrink-0 items-center gap-4 border-b pb-3">
        <FilterChips
          param="cat"
          label="Feed category"
          options={FEED_TABS}
          defaultValue="all"
          resetParams={["item"]}
          onChange={(v) => v !== category && setSwitching(true)}
        />
      </div>
      <ScrollArea maxHeight={560} label="News feed" onEndReached={cursor && !loadingMore && !switching ? more : undefined}>
        {switching ? (
          <div className="flex flex-col gap-4 py-5" aria-busy="true">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-[72px]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            className="min-h-[200px]"
            text={
              category === "all"
                ? "No news yet. Press Fetch now to load your sources."
                : `No ${label} items in the last 30 days.`
            }
          />
        ) : (
          <>
            {groupByDay(rows).map(([day, list]) => (
              <section key={day} aria-label={day}>
                <h3 className="text-muted m-0 pt-5 pb-1 text-xs font-medium">{day}</h3>
                {list.map((n) => (
                  <FeedItem key={n.id} n={n} />
                ))}
              </section>
            ))}
            {cursor && (
              <div className="flex justify-center py-5">
                <PillButton size="sm" onClick={more} disabled={loadingMore}>
                  {loadingMore ? "Loading…" : "Load more"}
                </PillButton>
              </div>
            )}
          </>
        )}
      </ScrollArea>
    </>
  );
}

function groupByDay(rows: FeedRow[]): [string, FeedRow[]][] {
  const groups = new Map<string, FeedRow[]>();
  for (const r of rows) groups.set(r.day, [...(groups.get(r.day) ?? []), r]);
  return [...groups];
}

function TierBadge({ n }: { n: FeedRow }) {
  if (n.score == null || (n.tier !== "urgent" && n.tier !== "important")) return null;
  const urgent = n.tier === "urgent";
  return (
    <span
      title={n.reason ?? undefined}
      className={cn(
        "rounded-chip inline-flex items-center gap-1.5 border py-px pr-px pl-2 text-[12px] font-medium whitespace-nowrap",
        urgent ? "text-accent-text bg-accent-soft border-accent/45" : "bg-chip border-border text-text-soft",
      )}
    >
      {urgent ? "Urgent" : "Important"}
      <ScoreBadge score={n.score} size={20} />
    </span>
  );
}

function FeedItem({ n }: { n: FeedRow }) {
  return (
    <article className="border-line grid grid-cols-[44px_minmax(0,1fr)] gap-x-4 border-b py-4 last:border-b-0">
      <span className="text-muted num pt-[3px] font-mono text-xs">{n.time}</span>
      <div className="flex min-w-0 flex-col gap-1.5">
        {n.url ? (
          <a
            href={n.url}
            target="_blank"
            rel="noreferrer"
            title={n.title}
            className="line-clamp-2 text-[15px] leading-[1.45] font-medium no-underline hover:underline"
          >
            {n.title}
          </a>
        ) : (
          <span title={n.title} className="line-clamp-2 text-[15px] leading-[1.45] font-medium">
            {n.title}
          </span>
        )}
        {n.summary && (
          <span title={n.summary} className="text-muted line-clamp-2 text-[13px]">
            {n.summary}
          </span>
        )}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-muted text-xs">{n.source}</span>
          <TierBadge n={n} />
          {n.readingCandidate && <SaveToReading itemId={n.id} bookId={n.bookId} />}
        </span>
      </div>
    </article>
  );
}

/** "Save to Reading" for arXiv/PDF items; once saved it links to the book (VITA-100). */
export function SaveToReading({ itemId, bookId: initial }: { itemId: number; bookId: number | null }) {
  const [bookId, setBookId] = useState(initial);
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();
  if (bookId)
    return (
      <Link href={`/reading?book=${bookId}`} className="text-ok rounded-chip inline-flex items-center gap-1 text-xs no-underline hover:underline">
        <BookmarkCheck size={14} aria-hidden />
        Saved, open in Reading
      </Link>
    );
  return (
    <button
      type="button"
      className="text-muted hover:text-text rounded-chip inline-flex cursor-pointer items-center gap-1 text-xs transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await saveToReadingAction(itemId);
          setError(!r.ok);
          if (r.ok) setBookId(r.bookId);
        })
      }
    >
      <BookmarkPlus size={14} aria-hidden />
      {pending ? "Saving…" : error ? "Could not save, try again" : "Save to Reading"}
    </button>
  );
}
