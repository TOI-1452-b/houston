// Owned by "Connections" (VITA-153). One row per Google / Microsoft sign-in. The refresh token
// lives here (encrypted) and is shared by the calendar and mail accounts that point at it via
// `connection_id`. Tokens are never returned by MCP (VITA-107).
import { pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export type ConnectionProvider = "google" | "microsoft";
/** ok = tokens work · reconnect = refresh token rejected, user must sign in again. */
export type ConnectionStatus = "ok" | "reconnect";

export const connections = pgTable(
  "connections",
  {
    id: serial("id").primaryKey(),
    provider: text("provider").$type<ConnectionProvider>().notNull(),
    /** Account email (lower case). Not a secret. */
    email: text("email").notNull(),
    displayName: text("display_name"),
    /** Microsoft only: "consumers" for Outlook.com accounts, otherwise the work tenant id. */
    tenantId: text("tenant_id"),
    /** encrypt(JSON { refreshToken, accessToken, expiresAt }). Never returned by MCP. */
    tokens: text("tokens"),
    /** Scopes the provider actually granted (normalised, see src/server/connections/providers.ts). */
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    status: text("status").$type<ConnectionStatus>().notNull().default("ok"),
    lastError: text("last_error"),
    /** Last successful token refresh by the worker (proves the grant still works). */
    lastCheckAt: timestamp("last_check_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("connections_provider_email_uq").on(t.provider, t.email)],
);
