import { boolean, index, integer, pgEnum, pgTable, primaryKey, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { books } from "./reading";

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
  /** Consecutive failed fetches; drives the retry backoff. */
  failureCount: integer("failure_count").notNull().default(0),
  /** Earliest time of the next fetch (interval or backoff). null = due now. */
  nextFetchAt: timestamp("next_fetch_at"),
  lastItemCount: integer("last_item_count"),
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
    /** Secondary dedup keys: same story via another source (see src/server/news/dedup.ts). */
    urlKey: text("url_key"),
    titleKey: text("title_key"),
    /** Book created by "Save to Reading"; keeps the item from the 30-day cleanup. */
    savedBookId: integer("saved_book_id").references(() => books.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("items_dedup_idx").on(t.dedupHash),
    index("items_published_idx").on(t.publishedAt),
    index("items_url_key_idx").on(t.urlKey),
    index("items_title_key_idx").on(t.titleKey),
    index("items_created_idx").on(t.createdAt),
    index("items_category_idx").on(t.category),
  ],
);

/** Every source that carried an item (the same story from two feeds is stored once). */
export const itemSources = pgTable(
  "item_sources",
  {
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    url: text("url"),
    seenAt: timestamp("seen_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.sourceId] })],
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
    /** Raw model score before the rule weight; lets threshold/weight changes be re-applied without the model. */
    modelScore: integer("model_score"),
    matchedRule: text("matched_rule"),
    /** Name of the mute rule that caps this item (score 0, never urgent); null = not muted. */
    mutedBy: text("muted_by"),
    oneLineSummary: text("one_line_summary"),
    reason: text("reason"),
    model: text("model"),
    tier: scoreTier("tier").notNull().default("normal"),
    dismissedAt: timestamp("dismissed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("item_scores_score_idx").on(t.score),
    index("item_scores_tier_idx").on(t.tier),
    index("item_scores_dismissed_idx").on(t.dismissedAt),
  ],
);

export const urgencyRules = pgTable("urgency_rules", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  matchTerms: text("match_terms").notNull(), // comma separated
  /** "boost" multiplies the model score by weight; "mute" keeps matching items out of urgent (no model call). */
  kind: text("kind").notNull().default("boost"),
  weight: real("weight").notNull().default(1),
  active: boolean("active").notNull().default(true),
  /** Optional scope: the rule only applies to items of this category and/or source. */
  scopeCategory: newsCategory("scope_category"),
  scopeSourceId: integer("scope_source_id").references(() => sources.id, { onDelete: "cascade" }),
});

/** Single row (id = 1). */
export const urgencySettings = pgTable("urgency_settings", {
  id: integer("id").primaryKey().default(1),
  basePrompt: text("base_prompt").notNull(),
  threshold: integer("threshold").notNull().default(80),
  model: text("model").notNull().default("haiku"),
  notifyMode: text("notify_mode").notNull().default("push_90"),
  /** Max items scored by the model per day (budget). null = env SCORING_DAILY_LIMIT, else 500. */
  dailyLimit: integer("daily_limit"),
});
