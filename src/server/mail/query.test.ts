import { describe, expect, it } from "vitest";
import { hasSearchableText, isEmptyQuery, likeEsc, parseMailQuery } from "./query";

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

describe("LIKE escaping (MAIL-32)", () => {
  it("matches %, _ and \\ literally", () => {
    expect(likeEsc("%%")).toBe("%\\%\\%%");
    expect(likeEsc("a_b")).toBe("%a\\_b%");
    expect(likeEsc("c:\\x")).toBe("%c:\\\\x%");
    expect(likeEsc("lena")).toBe("%lena%");
  });
  it("only letters or digits count as searchable", () => {
    expect(hasSearchableText("%%")).toBe(false);
    expect(hasSearchableText("''")).toBe(false);
    expect(hasSearchableText("\\\\")).toBe(false);
    expect(hasSearchableText("ä")).toBe(true);
    expect(hasSearchableText("%42")).toBe(true);
  });
});
