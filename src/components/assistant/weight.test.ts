import { describe, expect, it } from "vitest";
import { formatWeight, parseWeight } from "./weight";

describe("rule weight", () => {
  it("formats with a decimal point", () => {
    expect(formatWeight(1.6)).toBe("1.6");
    expect(formatWeight(2)).toBe("2");
  });
  it("parses point and comma, clamps and rounds", () => {
    expect(parseWeight("1.6")).toBe(1.6);
    expect(parseWeight("1,3")).toBe(1.3);
    expect(parseWeight("9")).toBe(5);
    expect(parseWeight("0")).toBe(0.1);
    expect(parseWeight("1.26")).toBe(1.3);
    expect(parseWeight("")).toBeNull();
    expect(parseWeight("abc")).toBeNull();
  });
});
