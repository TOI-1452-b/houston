import { cn } from "@/lib/cn";

/*
 * Truncation pattern (ux-rules 3.5, VITA-140): titles get two lines before "…", always with a
 * `title` tooltip holding the full text. Use inside flex rows: the wrapper sets `min-w-0`.
 */
export function ClampText({
  text,
  lines = 2,
  as: As = "span",
  className,
}: {
  text: string;
  lines?: 1 | 2 | 3;
  as?: "span" | "p" | "h2" | "h3" | "div";
  className?: string;
}) {
  return (
    <As
      title={text}
      className={cn(
        // No "block" next to line-clamp: it would override the -webkit-box display and stop the clamp.
        "min-w-0 break-words",
        lines === 1 ? "block truncate" : lines === 2 ? "line-clamp-2" : "line-clamp-3",
        className,
      )}
    >
      {text}
    </As>
  );
}

/**
 * Joins meta facts into one line (ux-rules 3.3): the first two non-empty parts, joined with a comma
 * (no middle dots, Hallmark floor 10); the rest are dropped. Order the parts by usefulness.
 */
export function metaLine(...parts: (string | number | null | undefined | false)[]): string {
  return parts
    .filter((p): p is string | number => p !== null && p !== undefined && p !== false && p !== "")
    .slice(0, 2)
    .join(", ");
}
