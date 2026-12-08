// Owned by milestone "6 · Assistant & MCP". Voice briefing runs (VITA-139).
import { index, integer, jsonb, pgTable, real, serial, text, timestamp } from "drizzle-orm/pg-core";

export const briefings = pgTable(
  "briefings",
  {
    id: serial("id").primaryKey(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    categories: jsonb("categories").$type<string[]>().notNull(),
    /** sha256 prefix of the summary prompt used, so runs with an edited prompt can be told apart. */
    promptVersion: text("prompt_version").notNull(),
    text: text("text").notNull(),
    model: text("model").notNull(),
    engine: text("engine").notNull(), // browser | elevenlabs
    /** Estimated spoken duration in seconds. */
    durationSec: integer("duration_sec"),
    /** Estimated cost in USD (Claude tokens + ElevenLabs characters). */
    costUsd: real("cost_usd"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    source: text("source").notNull().default("ui"), // ui | preview | mcp
  },
  (t) => [index("briefings_created_idx").on(t.createdAt)],
);
