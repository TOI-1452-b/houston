// Cross-module tables: settings, dashboard layout, MCP call log, app state.
import { integer, jsonb, pgTable, serial, text, timestamp, index, boolean, doublePrecision } from "drizzle-orm/pg-core";

/** Key/value settings. `secret` values are encrypted with ENCRYPTION_KEY (see src/lib/crypto.ts). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value"),
  secret: boolean("secret").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * One row per widget instance on the overview. `device` = desktop | phone.
 * The tile is the rectangle x / y / w / h on the 12-column grid (src/components/overview/grid.ts).
 * size / cols / rows are the old S/M/L/XL picker columns: still written (derived from w and h) so an
 * older build can read the table; rows that only have them (x is null) are converted on the next
 * load by `upgradeLegacyLayout()` in src/server/dashboard.ts.
 */
export const dashboardWidgets = pgTable(
  "dashboard_widgets",
  {
    id: serial("id").primaryKey(),
    device: text("device").notNull().default("desktop"),
    widget: text("widget").notNull(), // widget id from src/widgets/registry.ts
    x: integer("x"), // 0..11, column
    y: integer("y"), // row (64 px each incl. gap)
    w: integer("w"), // 1..12 columns
    h: integer("h"), // rows
    size: text("size").notNull(), // legacy: S | M | L | XL, derived from w/h
    cols: integer("cols").notNull(), // legacy: = w
    rows: integer("rows").notNull().default(1), // legacy: 1 | 2
    position: integer("position").notNull(), // reading order
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("dashboard_widgets_device_idx").on(t.device, t.position)],
);

export const mcpCalls = pgTable(
  "mcp_calls",
  {
    id: serial("id").primaryKey(),
    tool: text("tool").notNull(),
    argsSummary: text("args_summary"),
    resultStatus: text("result_status").notNull(), // ok | error | denied
    /** Anthropic usage of the call (e.g. summarize_file, VITA-116); null when the tool used no model. */
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: doublePrecision("cost_usd"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("mcp_calls_created_idx").on(t.createdAt)],
);

export const mcpTokens = pgTable("mcp_tokens", {
  id: serial("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  revokedAt: timestamp("revoked_at"),
});

export const workerHeartbeats = pgTable("worker_heartbeats", {
  id: text("id").primaryKey(), // job name
  lastRunAt: timestamp("last_run_at").notNull().defaultNow(),
  lastStatus: text("last_status"),
  lastError: text("last_error"),
});
