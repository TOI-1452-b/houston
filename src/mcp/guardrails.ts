import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { SECRET_SETTING_KEYS } from "@/lib/settings";

/**
 * Shared MCP guardrails (VITA-107). Every tool result passes through `redact` and
 * `scrubSecrets`; `src/mcp/server.ts` applies them centrally so module tools can't forget.
 *
 * Rules every tool follows:
 * - Secrets are never returned, set, tested or logged (denylist below).
 * - Destructive tools (`destructive: true`) need `confirm: true`; without it the server
 *   returns the tool's `preview` (what would be deleted) instead of running it.
 * - No `rotate_*` tools at all (token/key rotation is UI only).
 * - Every response that names an object returns `link` (dashboard path).
 * - IDs or unique names are accepted; use `resolveRef` so ambiguous names return candidates.
 * - 60 tool calls per minute; errors are short and say what to change.
 */

/* ---------------- Secrets denylist (one place) ---------------- */

/** Env variables that are infrastructure secrets. Values never leave the server. */
export const SECRET_ENV_NAMES = new Set([
  "DATABASE_URL",
  "POSTGRES_PASSWORD",
  "BETTER_AUTH_SECRET",
  "ENCRYPTION_KEY",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "RUSTFS_ACCESS_KEY",
  "RUSTFS_SECRET_KEY",
  "ANTHROPIC_API_KEY",
  "RESEND_API_KEY",
  "SMTP_PASSWORD",
  "OPENAI_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "MCP_TOKEN",
]);

/** Secret settings keys beyond the ones `setSetting` encrypts (belt and braces). */
const EXTRA_SECRET_SETTING_KEYS = ["mcp.token", "auth.passwordHash", "auth.secret"];

/** Field names that look like secrets. Matching keys are dropped from every response. */
export const SECRET_KEY_PATTERN =
  /(api[_-]?key|apikey|password|passwd|secret|token|credential|private[_-]?key|passwordHash|refresh_?token|access_?token|id_?token|encryption[_-]?key|database_?url)/i;

export function isSecretSettingKey(k: string) {
  return SECRET_SETTING_KEYS.has(k) || EXTRA_SECRET_SETTING_KEYS.includes(k) || SECRET_KEY_PATTERN.test(k);
}

export function isSecretEnvName(name: string) {
  if (SECRET_ENV_NAMES.has(name)) return true;
  if (/^(__)?NEXT/.test(name)) return false; // Next.js internals (origins, flags)
  if (/^HERMES_KEY_/.test(name)) return true; // per-agent Hermes keys (dispatch v2)
  return /(SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|DATABASE_URL)/i.test(name);
}

/** Drops secret-looking keys at any depth. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value instanceof Date) return value;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSecretSettingKey(k)) continue;
      out[k] = redact(v);
    }
    return out;
  }
  return value;
}

/**
 * Collects the actual secret values (decrypted secret settings + infra env values) so
 * they can be scrubbed from any text leaving the server, even under a harmless key.
 */
export async function collectSecretValues(): Promise<string[]> {
  const vals = new Set<string>();
  for (const name of Object.keys(process.env)) {
    if (!isSecretEnvName(name)) continue;
    const v = process.env[name];
    if (v && v.length >= 8) vals.add(v);
  }
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    try {
      const pw = decodeURIComponent(new URL(dbUrl).password);
      if (pw.length >= 6) vals.add(pw);
    } catch {}
  }
  try {
    const rows = await db.select().from(settings).where(eq(settings.secret, true));
    for (const r of rows) {
      try {
        const v = decrypt(String(r.value));
        if (v.length >= 6) vals.add(v);
      } catch {}
    }
  } catch {}
  // Longest first so overlapping values are replaced fully.
  return [...vals].sort((a, b) => b.length - a.length);
}

export function scrubSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (out.includes(s)) out = out.split(s).join("[redacted]");
  return out;
}

export function summarizeArgs(args: unknown, secrets: string[] = []): string {
  try {
    const s = scrubSecrets(JSON.stringify(redact(args)) ?? "", secrets);
    return s.length > 200 ? s.slice(0, 197) + "..." : s;
  } catch {
    return "";
  }
}

/* ---------------- Deep links ---------------- */

/** Rewrites every `link: "/path"` at any depth to `${base}/path` (deep links work outside the app). */
export function absolutizeLinks(value: unknown, base: string): unknown {
  if (Array.isArray(value)) return value.map((v) => absolutizeLinks(v, base));
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[k] = k === "link" && typeof v === "string" && v.startsWith("/") ? `${base}${v}` : absolutizeLinks(v, base);
    return out;
  }
  return value;
}

/* ---------------- Tool definition checks ---------------- */

/** Returns why a tool must not be exposed, or null when it is fine. */
export function toolPolicyViolation(t: { name: string; input: Record<string, unknown> }): string | null {
  if (/^rotate_/.test(t.name)) return "rotate_* tools are not offered via MCP";
  if (/(api_?key|password|secret|token)/i.test(t.name)) return "tool name touches a secret";
  for (const k of Object.keys(t.input)) if (isSecretSettingKey(k)) return `input field "${k}" looks like a secret`;
  return null;
}

/* ---------------- Rate limit ---------------- */

export const RATE_LIMIT_PER_MINUTE = 60;
const g = globalThis as unknown as { __mcpCalls?: number[] };

/** Sliding window over the last 60 s (per process). Returns seconds to wait, or 0. */
export function rateLimit(now = Date.now()): number {
  const hits = (g.__mcpCalls ??= []);
  while (hits.length && hits[0] <= now - 60_000) hits.shift();
  if (hits.length >= RATE_LIMIT_PER_MINUTE) return Math.ceil((hits[0] + 60_000 - now) / 1000);
  hits.push(now);
  return 0;
}

export function resetRateLimit() {
  g.__mcpCalls = [];
}

/* ---------------- Names or IDs ---------------- */

export type RefResult<T> =
  | { ok: true; item: T }
  | { ok: false; error: string; candidates?: { id: number | string; name: string }[] };

/**
 * Resolves an ID or a unique name (case-insensitive; exact match wins, then prefix/substring).
 * Ambiguous names return the candidates instead of guessing.
 */
export function resolveRef<T extends { id: number | string; name: string }>(
  ref: string | number,
  rows: T[],
  kind: string,
): RefResult<T> {
  const raw = String(ref).trim();
  const byId = rows.find((r) => String(r.id) === raw.replace(/^#/, ""));
  if (byId) return { ok: true, item: byId };
  const q = raw.toLowerCase();
  const exact = rows.filter((r) => r.name.toLowerCase() === q);
  if (exact.length === 1) return { ok: true, item: exact[0] };
  const loose = exact.length ? exact : rows.filter((r) => r.name.toLowerCase().includes(q));
  if (loose.length === 1) return { ok: true, item: loose[0] };
  if (loose.length === 0) return { ok: false, error: `No ${kind} matches "${raw}". Use an ID or an exact name.` };
  return {
    ok: false,
    error: `"${raw}" matches ${loose.length} ${kind}s. Call again with one of these IDs.`,
    candidates: loose.slice(0, 10).map((r) => ({ id: r.id, name: r.name })),
  };
}

/**
 * Thrown by tools when a name is ambiguous; the server returns `{ error, data: { candidates } }`
 * instead of a bare error so Claude can pick an ID (VITA-107).
 */
export class RefError extends Error {
  constructor(
    message: string,
    public candidates: { id: number | string; name: string }[] = [],
  ) {
    super(message);
  }
}

/** Like `resolveRef`, but throws `RefError` (with candidates) instead of returning a failure. */
export function requireRef<T extends { id: number | string; name: string }>(ref: string | number, rows: T[], kind: string): T {
  const r = resolveRef(ref, rows, kind);
  if (r.ok) return r.item;
  throw new RefError(r.error, r.candidates);
}

/** Errors stay short. */
export function shortError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const first = msg.split("\n")[0];
  return first.length > 240 ? first.slice(0, 237) + "..." : first;
}
