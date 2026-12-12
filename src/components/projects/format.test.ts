import { describe, expect, it } from "vitest";
import { parseEstimate } from "./format";

describe("parseEstimate", () => {
  it("reads hours, minutes and days", () => {
    expect(parseEstimate("90")).toBe(90);
    expect(parseEstimate("6h")).toBe(360);
    expect(parseEstimate("1.5 h")).toBe(90);
    expect(parseEstimate("1,5h")).toBe(90);
    expect(parseEstimate("90 min")).toBe(90);
    expect(parseEstimate("45 mins")).toBe(45);
    expect(parseEstimate("1h 30m")).toBe(90);
    expect(parseEstimate("2 hours 15 minutes")).toBe(135);
    expect(parseEstimate("1d")).toBe(480);
    expect(parseEstimate("")).toBeNull();
  });
  it("counts a bare number after hours as minutes", () => {
    expect(parseEstimate("1h30")).toBe(90);
    expect(parseEstimate("1h 30")).toBe(90);
  });
  it("rejects text it can't read instead of dropping it", () => {
    expect(() => parseEstimate("abc")).toThrow();
    expect(() => parseEstimate("1h foo")).toThrow();
    expect(() => parseEstimate("30 5")).toThrow();
    expect(() => parseEstimate("2 weeks")).toThrow();
  });
});
