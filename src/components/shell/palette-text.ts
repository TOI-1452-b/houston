import { formatDate, type DatePrefs } from "@/lib/format-date";
import type { SearchResult } from "@/lib/search/types";

/* Pure text helpers for the ⌘K palette (VITA-143), kept apart so they can be unit tested. */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^\d{1,2}:\d{2}$/;

/**
 * Makes a provider subtitle readable (ux-rules 3.3 / 3.8):
 * - "2026-12-08 · 14:30" becomes "08.12. 14:30" in the user's date format,
 * - at most one "·" per line (extra facts are dropped from the end),
 * - whitespace collapsed (snippets often carry line breaks).
 */
export function tidySubtitle(subtitle: string | undefined, prefs: DatePrefs, now?: Date): string {
  if (!subtitle) return "";
  const parts = subtitle
    .replace(/\s+/g, " ")
    .split(" · ")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  if (ISO_DAY.test(parts[0])) {
    const day = formatDate(parts[0], prefs, { now });
    if (parts[1] && HHMM.test(parts[1])) parts.splice(0, 2, `${day} ${parts[1]}`);
    else parts[0] = day;
  }
  return parts.slice(0, 2).join(" · ");
}

/**
 * Title + subtitle for a result row. A result without a title (e.g. a chat without a name)
 * shows its subtitle as the title instead of an empty row.
 */
export function resultText(r: Pick<SearchResult, "title" | "subtitle">, prefs: DatePrefs, now?: Date) {
  const title = r.title?.replace(/\s+/g, " ").trim() ?? "";
  const sub = tidySubtitle(r.subtitle, prefs, now);
  if (title) return { title, subtitle: sub };
  if (sub) return { title: sub, subtitle: "" };
  return { title: "Untitled", subtitle: "" };
}

/** Status line under the results: only says "No matches" once every provider has answered. */
export function searchStatus(q: string, state: "idle" | "loading" | "done" | "error", hasItems: boolean): string | null {
  const text = q.trim();
  if (text.length < 2) return hasItems || !text ? null : `No matches for “${text}”`;
  if (state === "loading" || state === "idle") return "Searching…";
  if (state === "error") return "Search failed. Check your connection and try again.";
  return hasItems ? null : `No matches for “${text}”`;
}
