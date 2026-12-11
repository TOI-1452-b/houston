// Custom keyboard shortcuts (docs/shortcuts.md). Only changes from the defaults are stored:
// `keys` is the shortcut ("shift+m n"), null = the user turned this action's shortcut off.
import { pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const shortcutBindings = pgTable(
  "shortcut_bindings",
  {
    /** Better Auth user id; "owner" under the dev auth bypass without a session. */
    userId: text("user_id").notNull(),
    /** Action id from src/lib/shortcuts/registry.ts. */
    actionId: text("action_id").notNull(),
    keys: text("keys"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.actionId] })],
);
