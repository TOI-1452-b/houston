// Owned by milestone "3 · News & urgent". Sources, rules and urgency settings are seeded by scripts/seed.ts.
// With --sample: three scored sample items so the Urgent card and the tile show content without an API key.
import { eq, like } from "drizzle-orm";
import { db } from "../index";
import { itemScores, itemSources, items, sources } from "../schema";
import { dedupKeys } from "../../server/news/dedup";
import type { SeedFn } from "./index";

const SAMPLES = [
  { source: "Hacker News", title: "Sample: critical vulnerability in a reverse proxy you run on Coolify", score: 96, model: 48, rule: "My stack + security", reason: "Affects software you run; patch available" },
  { source: "Y Combinator", title: "Sample: application deadline for the next batch in 5 days", score: 88, model: 55, rule: "Deadlines for my ventures", reason: "Deadline within a week" },
  { source: "BBC World", title: "Sample: major move in European tech stocks", score: 81, model: 81, rule: "Markets, high impact only", reason: "Large market move today" },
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
        summary: "Sample item for local development.",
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
      tier: "urgent",
      matchedRule: s.rule,
      reason: s.reason,
      oneLineSummary: s.title.replace("Sample: ", ""),
      model: "sample",
    });
  }
};
