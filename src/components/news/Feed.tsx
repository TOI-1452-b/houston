"use client";
// Feed card body: pill tabs that stay on top, list scrolls inside (max 560 px), loads more at the end.
import { useCallback, useRef, useState, useTransition } from "react";
import { ScrollArea } from "@/components/ui/layout";
import { EmptyState, PillButton, Skeleton } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { loadFeedAction, saveToReadingAction } from "@/app/(app)/news/actions";
import type { FeedRow } from "@/app/(app)/news/format";
import type { Category } from "@/server/news/config";

const TABS: { value: "all" | Category; label: string }[] = [
  { value: "all", label: "All" },
  { value: "tech", label: "Tech" },
  { value: "yc", label: "YC" },
  { value: "world", label: "World" },
  { value: "research", label: "Research" },
];

export function Feed({ initial, initialCursor }: { initial: FeedRow[]; initialCursor: string | null }) {
  const [tab, setTab] = useState<"all" | Category>("all");
  const [rows, setRows] = useState(initial);
  const [cursor, setCursor] = useState(initialCursor);
  const [loading, start] = useTransition();
  const loadingMore = useRef(false);
  const tabRef = useRef(tab);

  const pick = (t: "all" | Category) => {
    setTab(t);
    tabRef.current = t;
    setCursor(null);
    start(async () => {
      const page = await loadFeedAction({ category: t === "all" ? undefined : t });
      if (tabRef.current !== t) return;
      setRows(page.items);
      setCursor(page.nextCursor);
    });
  };

  const more = useCallback(async () => {
    if (!cursor || loadingMore.current) return;
    loadingMore.current = true;
    const t = tabRef.current;
    try {
      const page = await loadFeedAction({ category: t === "all" ? undefined : t, cursor });
      if (tabRef.current !== t) return;
      setRows((r) => [...r, ...page.items.filter((x) => !r.some((y) => y.id === x.id))]);
      setCursor(page.nextCursor);
    } finally {
      loadingMore.current = false;
    }
  }, [cursor]);

  return (
    <>
      <div role="tablist" aria-label="Feed category" className="border-line flex shrink-0 flex-wrap gap-x-7 gap-y-1 border-b pb-2">
        {TABS.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => pick(t.value)}
            className={cn(
              "cursor-pointer rounded-full px-3.5 py-2 font-mono text-[11px] tracking-[0.08em] uppercase transition-colors",
              tab === t.value ? "bg-text text-ground" : "text-muted hover:text-text",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ScrollArea maxHeight={560} label="News feed" onEndReached={cursor && !loading ? more : undefined}>
        {loading ? (
          <div className="flex flex-col gap-4 py-5" aria-busy="true">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-[84px]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            className="min-h-[200px]"
            text={tab === "all" ? "No news yet. Feeds are fetched in the background." : `No ${TABS.find((t) => t.value === tab)?.label} items in the last 30 days.`}
            action={
              tab !== "all" ? (
                <PillButton size="sm" onClick={() => pick("all")}>
                  Show all
                </PillButton>
              ) : undefined
            }
          />
        ) : (
          <>
            {rows.map((n) => (
              <FeedItem key={n.id} n={n} />
            ))}
            {cursor && (
              <div className="flex justify-center py-5">
                <PillButton size="sm" onClick={more}>
                  Load more
                </PillButton>
              </div>
            )}
          </>
        )}
      </ScrollArea>
    </>
  );
}

function FeedItem({ n }: { n: FeedRow }) {
  const [saved, setSaved] = useState(n.saved);
  const [pending, start] = useTransition();
  const title = (
    <span className="text-base leading-[1.45]">
      {n.title}
    </span>
  );
  return (
    <article className="group grid grid-cols-[56px_minmax(0,1fr)] gap-4 border-b border-[#1E1E1C] py-5">
      <span className="text-muted pt-0.5 font-mono text-xs">{n.time}</span>
      <div className="flex min-w-0 flex-col gap-1.5">
        {n.url ? (
          <a href={n.url} target="_blank" rel="noreferrer" className="no-underline hover:underline">
            {title}
          </a>
        ) : (
          title
        )}
        {n.summary && <span className="text-muted line-clamp-2 text-[13px]">{n.summary}</span>}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="lbl">
            {n.source} · {n.category}
          </span>
          {n.score != null && (n.tier === "urgent" || n.tier === "important") && (
            <span
              className={cn("font-mono text-[11px]", n.tier === "urgent" ? "text-accent" : "text-text-soft")}
              title={n.reason ?? undefined}
            >
              {n.score} · {n.tier}
            </span>
          )}
          {n.readingCandidate && (
            <button
              className="lbl hover:text-text cursor-pointer disabled:cursor-default"
              disabled={saved || pending}
              onClick={() =>
                start(async () => {
                  const r = await saveToReadingAction(n.id);
                  if (r.ok) setSaved(true);
                })
              }
            >
              {saved ? "Saved to Reading" : pending ? "Saving…" : "+ Save to Reading"}
            </button>
          )}
        </span>
      </div>
    </article>
  );
}
