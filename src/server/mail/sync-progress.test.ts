import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/settings", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

import { PAUSE_CAP_MS, QUOTA_ERROR_PATTERN, isPaused, joinSyncState, pauseAfterRateLimit, splitSyncState, syncProgress } from "./sync-progress";
import { pauseText, syncLine } from "@/components/mail/sync-status";

const NOW = 1_700_000_000_000;

describe("engine state in sync_state", () => {
  it("splits the connector cursor from the engine bookkeeping and joins them back", () => {
    const s = { historyId: "9", backfill: { after: 1 }, engine: { importing: true, imported: 40, pausedUntil: NOW + 1 } };
    const { cursor, engine } = splitSyncState(s);
    expect(cursor).toEqual({ historyId: "9", backfill: { after: 1 } });
    expect(engine).toEqual({ importing: true, imported: 40, pausedUntil: NOW + 1, pauses: undefined, pauseReason: undefined });
    expect(joinSyncState(cursor, engine)).toEqual(s);
    expect(joinSyncState(cursor, {})).toEqual(cursor);
    expect(splitSyncState({})).toEqual({ cursor: {}, engine: { importing: undefined, imported: undefined, pausedUntil: undefined, pauses: undefined, pauseReason: undefined } });
  });
});

describe("rate-limit pauses", () => {
  it("first pause about a minute, then doubling with jitter, capped at 30 min", () => {
    let e = pauseAfterRateLimit({}, null, "q", NOW, 1);
    expect(e.pausedUntil! - NOW).toBe(60_000);
    expect(e.pauses).toBe(1);
    e = pauseAfterRateLimit(e, null, "q", NOW, 1);
    expect(e.pausedUntil! - NOW).toBe(120_000);
    e = pauseAfterRateLimit(e, null, "q", NOW, 0.5);
    expect(e.pausedUntil! - NOW).toBe(180_000); // 4 min · 75 %
    for (let i = 0; i < 10; i++) e = pauseAfterRateLimit(e, null, "q", NOW, 1);
    expect(e.pausedUntil! - NOW).toBe(PAUSE_CAP_MS);
  });

  it("never shorter than Retry-After", () => {
    const e = pauseAfterRateLimit({}, 10 * 60_000, "q", NOW, 1);
    expect(e.pausedUntil! - NOW).toBe(10 * 60_000);
  });

  it("isPaused / syncProgress report the pause only while it lasts", () => {
    const e = pauseAfterRateLimit({ importing: true, imported: 1240 }, null, "q", NOW, 1);
    expect(isPaused(e, NOW + 59_000)).toBe(true);
    expect(isPaused(e, NOW + 61_000)).toBe(false);
    const state = joinSyncState({ pendingHistoryId: "1" }, e);
    expect(syncProgress(state, NOW)).toEqual({ importing: true, imported: 1240, pausedUntil: new Date(NOW + 60_000).toISOString() });
    expect(syncProgress(state, NOW + 120_000).pausedUntil).toBeNull();
  });
});

describe("status text", () => {
  it("shows import progress and pauses honestly, nothing when caught up", () => {
    expect(syncLine({ importing: true, imported: 1240, pausedUntil: null }, "gmail", NOW)).toBe("Importing mail… 1,240 so far");
    const until = new Date(NOW + 60_000).toISOString();
    expect(syncLine({ importing: true, imported: 300, pausedUntil: until }, "gmail", NOW)).toBe("Paused by Gmail for a minute · 300 imported so far");
    expect(syncLine({ importing: false, imported: 0, pausedUntil: until }, "microsoft", NOW)).toBe("Paused by Outlook for a minute");
    expect(pauseText("gmail", new Date(NOW + 4 * 60_000), NOW)).toBe("Paused by Gmail for 4 minutes");
    expect(syncLine({ importing: false, imported: 0, pausedUntil: null }, "gmail", NOW)).toBeNull();
  });
});

describe("accounts parked by the old misclassification", () => {
  it("the release pattern matches the stored quota error but not real auth errors", () => {
    const re = new RegExp(QUOTA_ERROR_PATTERN, "i");
    expect(
      re.test(
        "Gmail API 403: Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' — Reconnect Gmail: the token was revoked or the Gmail API is not enabled in your Google Cloud project",
      ),
    ).toBe(true);
    expect(re.test("Google token request failed: invalid_grant — Reconnect Gmail: the token was revoked")).toBe(false);
    expect(re.test("Gmail API 401: Invalid Credentials — Reconnect Google")).toBe(false);
  });
});
