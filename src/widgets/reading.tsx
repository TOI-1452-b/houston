// Owned by milestone "5 · Reading". Overview tile (design: Main.dc.html "Reading").
// S: progress ring, page, pages/day, goal status, small cover + title.
// M: the same with a larger cover row incl. author and cover source (VITA-102).
import { EmptyState, Tile } from "@/components/ui/primitives";
import { ProgressRing } from "@/components/ui/charts";
import { BookCover, coverLine } from "@/components/reading/BookCover";
import type { WidgetDef, WidgetProps } from "./types";

async function ReadingTile({ size }: WidgetProps) {
  // Imported lazily: a static import of the DB layer makes this an async module, and the widget
  // registry reads `readingWidget` at evaluation time (it would be undefined there).
  const { readingStats } = await import("@/server/reading/books");
  const s = await readingStats();
  const b = s.pinned;
  if (!b) {
    return (
      <Tile href="/reading" className="h-full">
        <span className="lbl">Reading</span>
        <EmptyState
          text="No book pinned yet."
          action={<span className="bg-text text-ground w-fit rounded-full px-3.5 py-1.5 text-[13px] font-medium">Pin a book</span>}
        />
      </Tile>
    );
  }
  const goal = b.goal;
  const status = !goal ? "no goal" : goal.delta >= 0 ? "on track" : goal.label;
  const tone = goal && goal.delta < 0 ? "text-accent" : goal ? "text-ok" : "text-muted";
  if (size === "S") {
    return (
      <Tile href="/reading" className="h-full gap-4 p-6">
        <span className="lbl">Reading</span>
        <div className="flex items-center gap-3">
          <ProgressRing value={b.percent} size={64} stroke={6} />
          <div className="flex min-w-0 flex-col gap-0.5 font-mono text-[11px] leading-snug">
            <span className="whitespace-nowrap">
              p. {b.page}
              {b.pages ? `/${b.pages}` : ""}
            </span>
            {goal && <span className="text-muted whitespace-nowrap">{goal.neededPerDay} p/day</span>}
            <span className={tone}>{status}</span>
          </div>
        </div>
        <div className="bg-inner mt-auto flex items-center gap-2.5 rounded-2xl p-2.5" title={coverLine(b)}>
          <BookCover book={b} width={36} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="line-clamp-2 text-[11px] leading-snug">{b.title}</span>
            <span className="text-faint font-mono text-[9px]">{coverLine(b, true)}</span>
          </div>
        </div>
      </Tile>
    );
  }
  return (
    <Tile href="/reading" className="h-full">
      <span className="lbl">Reading</span>
      <div className="flex items-center gap-5">
        <ProgressRing value={b.percent} size={96} stroke={8} />
        <div className="flex min-w-0 flex-col gap-1 font-mono text-xs">
          <span>
            p. {b.page}
            {b.pages ? ` / ${b.pages}` : ""}
          </span>
          {goal && <span className="text-muted">{goal.neededPerDay} p/day</span>}
          <span className={tone}>{status}</span>
        </div>
      </div>
      <div className="bg-inner flex items-center gap-3.5 rounded-2xl p-3">
        <BookCover book={b} width={60} />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="line-clamp-2 text-[13px] leading-snug">{b.title}</span>
          {b.author && <span className="text-muted truncate text-xs">{b.author}</span>}
          <span className="text-faint font-mono text-[10px]">{coverLine(b)}</span>
        </div>
      </div>
    </Tile>
  );
}

export const readingWidget: WidgetDef = {
  id: "reading",
  module: "reading",
  title: "Reading",
  description: "Pinned book progress, goal and cover.",
  sizes: ["S", "M"],
  needs: "a pinned PDF in the library",
  component: (p) => <ReadingTile {...p} />,
};
