import { describe, expect, it } from "vitest";
import { resultText, searchStatus, tidySubtitle } from "./palette-text";
import { DEFAULT_DATE_PREFS } from "@/lib/format-date";

const now = new Date("2026-12-09T10:00:00Z");

describe("palette text (VITA-143)", () => {
  it("formats ISO day + time in the user's date format", () => {
    expect(tidySubtitle("2026-12-08 · 14:30", DEFAULT_DATE_PREFS, now)).toBe("08.12. 14:30");
    expect(tidySubtitle("2027-01-08 · 09:00 · repeats", DEFAULT_DATE_PREFS, now)).toBe("08.01.2027 09:00 · repeats");
  });

  it("keeps at most one · and collapses whitespace", () => {
    expect(tidySubtitle("Urgency rule · ×3 · off", DEFAULT_DATE_PREFS, now)).toBe("Urgency rule · ×3");
    expect(tidySubtitle("Lena\n\n  Weber", DEFAULT_DATE_PREFS, now)).toBe("Lena Weber");
    expect(tidySubtitle(undefined, DEFAULT_DATE_PREFS, now)).toBe("");
  });

  it("never renders a row without a title", () => {
    expect(resultText({ title: "", subtitle: "Dear Mr. T" }, DEFAULT_DATE_PREFS, now)).toEqual({ title: "Dear Mr. T", subtitle: "" });
    expect(resultText({ title: "  " }, DEFAULT_DATE_PREFS, now)).toEqual({ title: "Untitled", subtitle: "" });
    expect(resultText({ title: "Quick note", subtitle: "Call notary" }, DEFAULT_DATE_PREFS, now)).toEqual({ title: "Quick note", subtitle: "Call notary" });
  });

  it("says Searching… until the server answered, then No matches", () => {
    expect(searchStatus("", "idle", true)).toBeNull();
    expect(searchStatus("notary", "loading", false)).toBe("Searching…");
    expect(searchStatus("notary", "loading", true)).toBe("Searching…");
    expect(searchStatus("notary", "done", false)).toBe("No matches for “notary”");
    expect(searchStatus("notary", "done", true)).toBeNull();
    expect(searchStatus("notary", "error", false)).toMatch(/try again/);
    expect(searchStatus("x", "idle", false)).toBe("No matches for “x”");
  });
});
