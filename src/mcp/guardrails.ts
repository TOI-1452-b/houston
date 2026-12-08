import "server-only";
import { SECRET_SETTING_KEYS } from "@/lib/settings";

/**
 * Shared MCP guardrails (VITA-107). Every tool result passes through `redact`.
 * The Assistant milestone extends this (confirm flows, deep links, more keys).
 */
const SECRET_KEY_PATTERN = /(api[_-]?key|password|secret|token|credential|passwordHash|refresh_?token|access_?token)/i;

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_SETTING_KEYS.has(k) || SECRET_KEY_PATTERN.test(k)) continue;
      out[k] = redact(v);
    }
    return out;
  }
  return value;
}

export function isSecretSettingKey(k: string) {
  return SECRET_SETTING_KEYS.has(k) || SECRET_KEY_PATTERN.test(k);
}

export function summarizeArgs(args: unknown): string {
  try {
    const s = JSON.stringify(redact(args));
    return s.length > 200 ? s.slice(0, 197) + "..." : s;
  } catch {
    return "";
  }
}
