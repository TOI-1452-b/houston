import { describe, expect, it } from "vitest";
import { countMatches, tierCounts } from "./urgency-core";

describe("urgency test helpers", () => {
  it("counts tiers for a draft threshold", () => {
    expect(tierCounts([95, 82, 70, 61, 59, null], 80)).toEqual({ urgent: 2, important: 2, normal: 1 });
    expect(tierCounts([95, 82, 70], 90)).toEqual({ urgent: 1, important: 2, normal: 0 });
  });
  it("matches whole terms in title and summary", () => {
    const rows = [
      { title: "Critical CVE in Postgres", summary: null },
      { title: "Postgresql tips", summary: "nothing" },
      { title: "EU tax change", summary: "new regulation" },
    ];
    expect(countMatches({ name: "stack", matchTerms: "postgres, cve", weight: 2, active: true }, rows)).toBe(1);
    expect(countMatches({ name: "eu", matchTerms: "regulation", weight: 1, active: true }, rows)).toBe(1);
    expect(countMatches({ name: "off", matchTerms: "postgres", weight: 1, active: false }, rows)).toBe(0);
  });
});
