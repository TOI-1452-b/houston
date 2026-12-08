import { describe, expect, it } from "vitest";
import { greetingFor, isValidTimeZone, zonedDateKey, zonedDayStart, zonedHour } from "./time";

describe("time zone helpers", () => {
  const at = new Date("2026-12-08T23:30:00Z"); // 00:30 next day in Berlin, 18:30 in New York
  it("computes the local day", () => {
    expect(zonedDateKey("Europe/Berlin", at)).toBe("2026-12-09");
    expect(zonedDateKey("America/New_York", at)).toBe("2026-12-08");
  });
  it("finds local midnight as a UTC instant", () => {
    expect(zonedDayStart("Europe/Berlin", at).toISOString()).toBe("2026-12-08T23:00:00.000Z");
    expect(zonedDayStart("America/New_York", at).toISOString()).toBe("2026-12-08T05:00:00.000Z");
    expect(zonedDayStart("Europe/Berlin", at, 1).toISOString()).toBe("2026-12-09T23:00:00.000Z");
    // DST: Berlin summer time
    expect(zonedDayStart("Europe/Berlin", new Date("2026-07-01T12:00:00Z")).toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });
  it("hour and greeting follow the zone", () => {
    expect(zonedHour("America/New_York", at)).toBe(18);
    expect(greetingFor(18)).toBe("Good evening");
    expect(greetingFor(9, "de")).toBe("Guten Morgen");
  });
  it("validates zones", () => {
    expect(isValidTimeZone("Europe/Berlin")).toBe(true);
    expect(isValidTimeZone("Mars/Base")).toBe(false);
  });
});
