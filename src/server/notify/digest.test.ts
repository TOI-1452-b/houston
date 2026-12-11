import { describe, expect, it } from "vitest";
import { buildDigest, inDigestWindow } from "./digest-core";
import { mergePrefs, normalizePrefs, DEFAULT_PREFS } from "./prefs-core";
import { sampleFor } from "./samples";

describe("morning digest nudge", () => {
  it("is one line with counts and the next fixed thing", () => {
    expect(buildDigest({ events: 2, tasks: 3, overdue: 1, reminders: 1, next: { time: "09:30", title: "Standup" } })).toEqual({
      title: "Today: 2 events, 3 tasks, 1 reminder, 1 overdue",
      body: "First up: 09:30 Standup",
      shortText: "Today: 2 events, 3 tasks, 1 reminder, 1 overdue",
    });
  });
  it("leaves out zeros and has no body without a next item", () => {
    expect(buildDigest({ events: 0, tasks: 1, overdue: 0, reminders: 0 })).toEqual({ title: "Today: 1 task", body: null, shortText: "Today: 1 task" });
  });
  it("sends nothing on an empty day", () => {
    expect(buildDigest({ events: 0, tasks: 0, overdue: 0, reminders: 0, next: null })).toBeNull();
  });
  it("goes out in the two hours after the digest time, local time", () => {
    const tz = "Europe/Berlin";
    expect(inDigestWindow(new Date("2026-12-11T06:29:00Z"), tz, "07:30")).toBe(false);
    expect(inDigestWindow(new Date("2026-12-11T06:30:00Z"), tz, "07:30")).toBe(true);
    expect(inDigestWindow(new Date("2026-12-11T08:29:00Z"), tz, "07:30")).toBe(true);
    expect(inDigestWindow(new Date("2026-12-11T08:30:00Z"), tz, "07:30")).toBe(false);
  });
});

describe("notification prefs", () => {
  it("ignores removed types and old fields in saved settings", () => {
    const p = normalizePrefs({
      matrix: { due_soon: "telegram", overdue: "mail", project_at_risk: "mail", task_by_claude: "off", urgent_news: "telegram", reminder: "bogus" },
      leadMinutes: 60,
    } as never);
    expect(p.matrix).toEqual({ reminder: "mail", urgent_news: "telegram", digest: "mail" });
    expect(p).not.toHaveProperty("leadMinutes");
  });
  it("merges a patch and refuses unknown types with a readable message", () => {
    expect(mergePrefs(DEFAULT_PREFS, { matrix: { digest: "off" } as never }).matrix.digest).toBe("off");
    expect(() => mergePrefs(DEFAULT_PREFS, { matrix: { due_soon: "mail" } as never })).toThrow(/Unknown notification type "due_soon"/);
    expect(() => mergePrefs(DEFAULT_PREFS, { digestTime: "7.30" })).toThrow(/HH:MM/);
  });
});

describe("row test messages", () => {
  it("uses today's real digest when there is one", () => {
    expect(sampleFor("digest", { title: "Today: 1 task", body: null, shortText: "Today: 1 task" }).title).toBe("Today: 1 task");
    expect(sampleFor("digest", null).body).toMatch(/no digest is sent/);
    expect(sampleFor("urgent_news", null).link).toBe("/news");
    expect(sampleFor("reminder", null).link).toBe("/reminders");
  });
});
