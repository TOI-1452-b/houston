import { describe, expect, it } from "vitest";
import { isEmptyQuery, parseMailQuery } from "./query";

describe("search syntax", () => {
  it("splits operators from free text", () => {
    const q = parseMailQuery('from:lena has:attachment "data room" before:2026-12-01 is:unread atlas');
    expect(q.from).toEqual(["lena"]);
    expect(q.hasAttachment).toBe(true);
    expect(q.unread).toBe(true);
    expect(q.before?.getFullYear()).toBe(2026);
    expect(q.text).toContain("data room");
    expect(q.text).toContain("atlas");
  });
  it("understands German dates", () => {
    expect(parseMailQuery("after:1.12.2026").after?.getMonth()).toBe(11);
  });
  it("empty query", () => {
    expect(isEmptyQuery(parseMailQuery("   "))).toBe(true);
    expect(isEmptyQuery(parseMailQuery("to:me@x.com"))).toBe(false);
  });
});
