"use client";
// Long lists render the first `pageSize` rows and a "Load more" button at the end (VITA-118).
// Rows come in as ready-made <li> elements, so server pages can use it without a client rewrite.
import { useState } from "react";
import { PillButton } from "./primitives";

export function LoadMoreList({
  items,
  pageSize = 20,
  className,
}: {
  items: React.ReactNode[];
  pageSize?: number;
  className?: string;
}) {
  const { visible, more } = useLoadMore(items, pageSize);
  return (
    <>
      <ul className={className}>{visible}</ul>
      {more}
    </>
  );
}

/** Same for client lists with their own markup: `visible` rows plus the `more` button (or null). */
export function useLoadMore<T>(items: T[], pageSize = 20) {
  const [shown, setShown] = useState(pageSize);
  const rest = items.length - shown;
  const more =
    rest > 0 ? (
      <div className="flex justify-center py-3">
        <PillButton size="sm" type="button" onClick={() => setShown((n) => n + pageSize)}>
          Load more · {rest}
        </PillButton>
      </div>
    ) : null;
  return { visible: items.slice(0, shown), more, showAll: () => setShown(Infinity) };
}
