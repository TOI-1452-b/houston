import { describe, expect, it } from "vitest";
import { formatDate, formatTime } from "./format-date";

const now = new Date("2026-12-09T10:00:00Z");
const de = { dateFormat: "DD.MM.YYYY", timeZone: "Europe/Berlin" } as const;

describe("formatDate", () => {
  it("drops the year inside the current year", () => {
    expect(formatDate("2026-12-06", de, { now })).toBe("06.12.");
    expect(formatDate("2027-01-08", de, { now })).toBe("08.01.2027");
  });
  it("follows each date format", () => {
    expect(formatDate("2027-01-08", { ...de, dateFormat: "YYYY-MM-DD" }, { now })).toBe("2027-01-08");
    expect(formatDate("2027-01-08", { ...de, dateFormat: "MM/DD/YYYY" }, { now })).toBe("01/08/2027");
    expect(formatDate("2026-01-08", { ...de, dateFormat: "D MMM YYYY" }, { now })).toBe("8 Jan");
  });
  it("uses the user's time zone for instants", () => {
    // 23:30 UTC on Dec 31 is already Jan 1 in Berlin.
    expect(formatDate(new Date("2026-12-31T23:30:00Z"), de, { now, time: true })).toBe("01.01.2027 00:30");
    expect(formatTime(new Date("2026-12-09T13:05:00Z"), { ...de, dateFormat: "MM/DD/YYYY" })).toBe("2:05 PM");
  });
  it("keeps plain day strings on their day and ignores time for them", () => {
    expect(formatDate("2026-03-01", { ...de, timeZone: "Pacific/Honolulu" }, { now, time: true })).toBe("01.03.");
  });
  it("can force the year and add the weekday", () => {
    expect(formatDate("2026-12-08", de, { now, year: "always", weekday: true })).toBe("Tue 08.12.2026");
  });
  it("returns empty text for missing or invalid input", () => {
    expect(formatDate(null)).toBe("");
    expect(formatDate("nope")).toBe("");
  });
});
