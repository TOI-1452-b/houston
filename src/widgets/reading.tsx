// Owned by milestone "5 · Reading". Overview tile (design: Main.dc.html "Reading"; VITA-141).
// S: percent read, page, goal status, book title. M: + progress ring, cover with author and what the goal needs per day.
import { Chip, EmptyState } from "@/components/ui/primitives";
import { Tile } from "@/components/ui/tile";
import { ClampText } from "@/components/ui/text";
import { ProgressRing } from "@/components/ui/charts";
import { BookCover } from "@/components/reading/BookCover";
import type { WidgetDef, WidgetProps } from "./types";

async function ReadingTile({ size }: WidgetProps) {
  // Imported lazily: a static import of the DB layer makes this an async module, and the widget
  // registry reads `readingWidget` at evaluation time (it would be undefined there).
  const { readingStats } = await import("@/server/reading/books");
  const s = await readingStats();
  const b = s.pinned;
  if (!b) {
    return (
      <Tile href="/reading" className="h-full" title="Reading">
        <EmptyState
          text="Pin a book to see your progress here."
          action={
            <span className="bg-text text-ground w-fit rounded-full px-3.5 py-1.5 text-[13px] font-medium">
              Pin a book
            </span>
          }
        />
      </Tile>
    );
  }
  const goal = b.goal;
  const finished = b.finished || goal?.status === "finished";
  // One status, never "100%" next to "on track · 0 p/day".
  const badge = finished ? (
    <Chip tone="ok">Finished</Chip>
  ) : !goal ? undefined : goal.status === "behind" ? (
    <Chip tone="accent">{goal.label}</Chip>
  ) : (
    <Chip tone="ok">{goal.status === "ahead" ? goal.label : "On track"}</Chip>
  );
  const pageLine = finished
    ? b.pages
      ? `All ${b.pages} pages read`
      : "Read to the end"
    : b.pages
      ? `Page ${b.page} of ${b.pages}`
      : `Page ${b.page}`;
  const goalLine =
    !finished && goal && goal.neededPerDay > 0
      ? `Read ${Math.ceil(goal.neededPerDay)} pages a day to reach your goal`
      : !finished && !goal
        ? "No goal set"
        : null;

  if (size === "S") {
    return (
      <Tile
        href="/reading"
        className="h-full"
        title="Reading"
        badge={badge}
        value={b.percent}
        unit="% read"
        line={pageLine}
      >
        <ClampText text={b.title} className="mt-auto text-[13px] leading-snug" />
      </Tile>
    );
  }
  return (
    <Tile href="/reading" className="h-full" title="Reading" badge={badge}>
      <div className="flex items-center gap-5">
        <ProgressRing value={b.percent} size={88} stroke={8} />
        <div className="flex min-w-0 flex-col gap-1 text-[13px]">
          <span className="num">{pageLine}</span>
          {goalLine && <span className="text-muted">{goalLine}</span>}
        </div>
      </div>
      <div className="bg-inner mt-auto flex items-center gap-3.5 rounded-2xl p-3">
        <BookCover book={b} width={48} />
        <div className="flex min-w-0 flex-col gap-1">
          <ClampText text={b.title} className="text-[13px] leading-snug" />
          {b.author && <ClampText text={b.author} lines={1} className="text-muted text-xs" />}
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
