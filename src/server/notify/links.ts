// Signed action links for mail ("Mark done"), valid 24 h. One-time in effect: the action
// refers to a specific occurrence (reminders) or an open task, so a second use finds it done.
import { createHmac } from "node:crypto";
import { safeEqual } from "@/lib/crypto";

export type ActionPayload = { k: "reminder" | "task"; id: number; a: "done"; occ?: string; exp: number };

function secret(): string {
  const k = process.env.ENCRYPTION_KEY;
  if (!k) throw new Error("ENCRYPTION_KEY is not set");
  return `notify-action:${k}`;
}

function sig(body: string): string {
  return createHmac("sha256", secret()).update(body).digest("base64url");
}

export function signAction(p: Omit<ActionPayload, "exp">, ttlMs = 24 * 3600 * 1000, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...p, exp: now + ttlMs })).toString("base64url");
  return `${body}.${sig(body)}`;
}

export function verifyAction(token: string, now = Date.now()): ActionPayload | null {
  const [body, s] = token.split(".");
  if (!body || !s || !safeEqual(sig(body), s)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ActionPayload;
    if (typeof p.exp !== "number" || p.exp < now) return null;
    if ((p.k !== "reminder" && p.k !== "task") || !Number.isInteger(p.id)) return null;
    return p;
  } catch {
    return null;
  }
}

export const actionPath = (token: string) => `/api/notify/action?t=${encodeURIComponent(token)}`;
