import { cn } from "@/lib/cn";
import { Card, TileSurface } from "./primitives";

/*
 * One tile anatomy for widgets and stat cards (ux-rules 2.1, VITA-140):
 *   title row (title left, at most one status badge right)
 *   → main value → one supporting line → optional detail list.
 * Nothing else. The title is sentence case, 13px/500, muted (`.tile-title`); the value is a mono reading.
 */

export function TileTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("tile-title min-w-0 truncate", className)}>{children}</span>;
}

export function Tile({
  title,
  badge,
  value,
  unit,
  line,
  children,
  href,
  accent,
  className,
  "aria-label": ariaLabel,
}: {
  /** Tile title, in sentence case (`.tile-title`). */
  title: string;
  /** At most one status badge, e.g. `<Chip tone="accent">2 overdue</Chip>`. */
  badge?: React.ReactNode;
  /** Main value: a number, a short phrase, or a title. Numbers get tabular figures. */
  value?: React.ReactNode;
  unit?: string;
  /** One supporting line. Long text is cut to one line with a tooltip. */
  line?: React.ReactNode;
  /** Optional detail list (e.g. a `ScrollArea` with rows) or an `EmptyState`. */
  children?: React.ReactNode;
  /** Whole tile becomes a link (hover tints). Don't nest other links inside then. */
  href?: string;
  accent?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const body = (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3">
        <TileTitle>{title}</TileTitle>
        {badge}
      </div>
      {value != null && value !== "" && (
        <div className={cn("big num min-w-0 text-[40px] break-words", accent && "text-accent-text")}>
          {value}
          {unit && <span className="text-muted ml-1.5 font-sans text-[15px] tracking-normal">{unit}</span>}
        </div>
      )}
      {line != null && line !== "" && (
        <p
          className="text-muted m-0 -mt-2 min-w-0 truncate text-[13px]"
          title={typeof line === "string" ? line : undefined}
        >
          {line}
        </p>
      )}
      {children != null && <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>}
    </>
  );
  if (href)
    return (
      <TileSurface href={href} aria-label={ariaLabel} className={cn("gap-4 p-5", className)}>
        {body}
      </TileSurface>
    );
  return (
    <Card aria-label={ariaLabel} className={cn("gap-4 p-5", className)}>
      {body}
    </Card>
  );
}

/** Row of tiles, equal heights. For stat numbers prefer `KpiRow` (one line of chips on phones) or a summary line. */
export function TileRow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] items-stretch gap-3", className)}>
      {children}
    </div>
  );
}
