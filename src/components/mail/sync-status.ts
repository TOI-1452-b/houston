// Sync status line for the mailbox card and the inbox sidebar (client-safe, no server imports).
import type { SyncProgress } from "@/server/mail/sync-progress";

const who = (provider: string) =>
  provider === "gmail" ? "Gmail" : provider === "microsoft" ? "Outlook" : "the mail server";

/** "Paused by Gmail for a minute" / "… for 4 minutes". */
export function pauseText(provider: string, pausedUntil: string | Date, now = Date.now()): string {
  const min = Math.max(1, Math.round((new Date(pausedUntil).getTime() - now) / 60_000));
  return `Paused by ${who(provider)} for ${min === 1 ? "a minute" : `${min} minutes`}`;
}

const n = (x: number) => x.toLocaleString("en-US");

/** Null when there is nothing to say (caught up). A rate-limit pause is information, not an error. */
export function syncLine(p: SyncProgress | null | undefined, provider: string, now = Date.now()): string | null {
  if (!p) return null;
  if (p.pausedUntil) {
    const base = pauseText(provider, p.pausedUntil, now);
    return p.importing ? `${base} · ${n(p.imported)} imported so far` : base;
  }
  if (p.importing) return `Importing mail… ${n(p.imported)} so far`;
  return null;
}
