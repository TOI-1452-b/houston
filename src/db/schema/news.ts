import { boolean, index, integer, pgEnum, pgTable, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const newsCategory = pgEnum("news_category", ["tech", "yc", "world", "research"]);
export const scoreTier = pgEnum("score_tier", ["urgent", "important", "normal"]);

export const sources = pgTable("sources", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  category: newsCategory("category").notNull(),
  fetchIntervalMinutes: integer("fetch_interval_minutes").notNull().default(30),
  active: boolean("active").notNull().default(true),
  lastFetchedAt: timestamp("last_fetched_at"),
  lastError: text("last_error"),
});

export const items = pgTable(
  "items",
  {
    id: serial("id").primaryKey(),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    guid: text("guid"),
    url: text("url"),
    title: text("title").notNull(),
    summary: text("summary"),
    publishedAt: timestamp("published_at"),
    category: newsCategory("category").notNull(),
    dedupHash: text("dedup_hash").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("items_dedup_idx").on(t.dedupHash), index("items_published_idx").on(t.publishedAt)],
);

export const itemScores = pgTable(
  "item_scores",
  {
    id: serial("id").primaryKey(),
    itemId: integer("item_id")
      .notNull()
      .unique()
      .references(() => items.id, { onDelete: "cascade" }),
    score: integer("score").notNull(),
    matchedRule: text("matched_rule"),
    reason: text("reason"),
    model: text("model"),
    tier: scoreTier("tier").notNull().default("normal"),
    dismissedAt: timestamp("dismissed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("item_scores_score_idx").on(t.score)],
);

export const urgencyRules = pgTable("urgency_rules", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  matchTerms: text("match_terms").notNull(), // comma separated
  weight: real("weight").notNull().default(1),
  active: boolean("active").notNull().default(true),
});

/** Single row (id = 1). */
export const urgencySettings = pgTable("urgency_settings", {
  id: integer("id").primaryKey().default(1),
  basePrompt: text("base_prompt").notNull(),
  threshold: integer("threshold").notNull().default(80),
  model: text("model").notNull().default("haiku"),
  notifyMode: text("notify_mode").notNull().default("push_90"),
});
