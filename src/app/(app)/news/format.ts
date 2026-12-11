// Serializable row shapes for the News client components.
import "server-only";
import { getDatePrefs } from "@/lib/date-prefs";
import { formatDate, formatTime as formatClock, type DatePrefs } from "@/lib/format-date";
import { CATEGORY_LABEL, isReadingCandidate, type NewsRow } from "@/server/news/queries";

export type FeedRow = {
  id: number;
  /** Day group the feed shows above the row: "Today", "Yesterday", "Mon 07.12." (Settings › Date format). */
  day: string;
  /** Clock time in the user's time zone ("14:12"). */
  time: string;
  title: string;
  url: string | null;
  summary: string | null;
  source: string;
  category: string;
  score: number | null;
  tier: string | null;
  matchedRule: string | null;
  reason: string | null;
  readingCandidate: boolean;
  saved: boolean;
  /** Reading book this item was saved as (Save to Reading). */
  bookId: number | null;
  sample: boolean;
  /** Tasks already made from this item. */
  tasks: number;
};

let prefsCache: { prefs: DatePrefs; at: number } | null = null;

async function prefs() {
  if (!prefsCache || Date.now() - prefsCache.at > 60_000) prefsCache = { prefs: await getDatePrefs(), at: Date.now() };
  return prefsCache.prefs;
}

function dayKey(d: Date, p: DatePrefs) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: p.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "Today", "Yesterday" or the date in the user's format with weekday ("Mon 07.12."). */
export async function formatDay(d: Date) {
  const p = await prefs();
  const key = dayKey(d, p);
  if (key === dayKey(new Date(), p)) return "Today";
  if (key === dayKey(new Date(Date.now() - 86_400_000), p)) return "Yesterday";
  return formatDate(d, p, { weekday: true });
}

/** Time for today ("14:12"), the date in the user's format for older items ("07.12."). */
export async function formatTime(d: Date) {
  const p = await prefs();
  return dayKey(d, p) === dayKey(new Date(), p) ? formatClock(d, p) : formatDate(d, p);
}

export async function toFeedRow(r: NewsRow): Promise<FeedRow> {
  const p = await prefs();
  return {
    id: r.id,
    day: await formatDay(r.publishedAt),
    time: formatClock(r.publishedAt, p),
    title: r.title,
    url: r.url,
    summary: r.oneLineSummary || r.summary,
    source: r.source,
    category: CATEGORY_LABEL[r.category],
    score: r.reason === "not scored" ? null : r.score,
    tier: r.tier,
    matchedRule: r.matchedRule,
    reason: r.reason === "not scored" ? null : r.reason,
    readingCandidate: isReadingCandidate(r),
    saved: r.savedBookId != null,
    bookId: r.savedBookId,
    sample: r.sample,
    tasks: r.taskCount ?? 0,
  };
}
