// Serializable row shapes for the News client components.
import "server-only";
import { CATEGORY_LABEL, isReadingCandidate, todayStart, type NewsRow } from "@/server/news/queries";

export type FeedRow = {
  id: number;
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
};

let tzCache: { tz: string; at: number } | null = null;

async function tz() {
  if (!tzCache || Date.now() - tzCache.at > 60_000) tzCache = { tz: (await todayStart()).tz, at: Date.now() };
  return tzCache.tz;
}

/** "14:12" for today, "7 Dec" for older. */
export async function formatTime(d: Date) {
  const timeZone = await tz();
  const day = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  if (day(d) === day(new Date()))
    return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(d);
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(d);
}

export async function toFeedRow(r: NewsRow): Promise<FeedRow> {
  return {
    id: r.id,
    time: await formatTime(r.publishedAt),
    title: r.title,
    url: r.url,
    summary: r.oneLineSummary || r.summary,
    source: r.source,
    category: CATEGORY_LABEL[r.category],
    score: r.reason === "not scored" ? null : r.score,
    tier: r.tier,
    matchedRule: r.matchedRule,
    reason: r.reason,
    readingCandidate: isReadingCandidate(r),
    saved: r.savedBookId != null,
  };
}
