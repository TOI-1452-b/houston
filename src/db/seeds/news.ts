// Owned by milestone "3 · News & urgent". Sources, rules and urgency settings are seeded by scripts/seed.ts.
// With --sample: five scored sample items (three urgent, one important, one normal) so the Urgent card and the tile show content without an API key.
import { eq, like } from "drizzle-orm";
import { db } from "../index";
import { itemScores, itemSources, items, sources } from "../schema";
import { dedupKeys } from "../../server/news/dedup";
import { tierFor } from "../../server/news/scoring-core";
import type { SeedFn } from "./index";

const SAMPLES = [
  { source: "Hacker News", title: "Critical vulnerability in a reverse proxy you run on Coolify", summary: "A remote code execution bug is fixed in the latest release; older versions are exposed.", score: 96, model: 48, rule: "My stack + security", reason: "Affects software you run; patch available" },
  { source: "Y Combinator blog", title: "Application deadline for the next batch in 5 days", summary: "Applications close on Monday; late applications are reviewed after the batch starts.", score: 88, model: 55, rule: "Deadlines for my ventures", reason: "Deadline within a week" },
  { source: "BBC World", title: "Major move in European tech stocks", summary: "Tech shares fell sharply after a surprise rate decision.", score: 81, model: 81, rule: "Markets, high impact only", reason: "Large market move today" },
  { source: "Hacker News", title: "Postgres 18 ships asynchronous I/O and faster upgrades", summary: "The new release speeds up sequential scans and keeps planner stats across major upgrades.", score: 68, model: 68, rule: null, reason: "Relevant to your stack, no action needed" },
  { source: "BBC World", title: "EU agrees on new rules for AI model transparency", summary: "Providers of large models must publish training data summaries from next year.", score: 41, model: 41, rule: null, reason: "General interest" },
];

export const seedNews: SeedFn = async ({ sample }) => {
  if (!sample) return;
  const existing = await db.select({ id: items.id }).from(items).where(like(items.guid, "sample:%")).limit(1);
  if (existing.length) return;
  for (const [i, s] of SAMPLES.entries()) {
    const [src] = await db.select().from(sources).where(eq(sources.name, s.source));
    if (!src) continue;
    const guid = `sample:${i}`;
    const k = dedupKeys({ guid, url: null, title: s.title }, src.id);
    const [row] = await db
      .insert(items)
      .values({
        sourceId: src.id,
        guid,
        title: s.title,
        summary: s.summary,
        publishedAt: new Date(Date.now() - (i + 1) * 25 * 60_000),
        category: src.category,
        dedupHash: k.dedupHash,
        urlKey: k.urlKey,
        titleKey: k.titleKey,
      })
      .onConflictDoNothing()
      .returning({ id: items.id });
    if (!row) continue;
    await db.insert(itemSources).values({ itemId: row.id, sourceId: src.id }).onConflictDoNothing();
    await db.insert(itemScores).values({
      itemId: row.id,
      score: s.score,
      modelScore: s.model,
      tier: tierFor(s.score, 80),
      matchedRule: s.rule,
      reason: s.reason,
      oneLineSummary: s.summary,
      model: "sample",
    });
  }
};
