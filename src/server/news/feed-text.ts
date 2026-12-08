// Plain-text helpers for feed entries (no I/O).

export const stripHtml = (s: string) =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

/** Short summary from the feed text (no AI). Drops HN's "Article URL / Comments URL" boilerplate. */
export function feedSummary(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = stripHtml(raw)
    .replace(/(Article URL|Comments URL|Points|# Comments):\s*\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return null;
  return s.length > 400 ? s.slice(0, 397).replace(/\s+\S*$/, "") + "…" : s;
}

