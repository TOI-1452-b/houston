import { describe, expect, it } from "vitest";
import { backoffMinutes, dedupKeys, findDuplicate, normalizeTitle, normalizeUrl, type ExistingKeys } from "./dedup";
import { feedSummary } from "./feed-text";

describe("normalizeUrl", () => {
  it("drops scheme, www, hash, trailing slash and tracking params; sorts the query", () => {
    expect(normalizeUrl("https://www.Example.com/a/b/?utm_source=x&b=2&a=1#top")).toBe("example.com/a/b?a=1&b=2");
    expect(normalizeUrl("http://example.com/a/b")).toBe("example.com/a/b");
  });
  it("returns null for non-http values", () => {
    expect(normalizeUrl("tag:example.com,2024:1")).toBeNull();
    expect(normalizeUrl(null)).toBeNull();
  });
});

describe("normalizeTitle", () => {
  it("ignores case, accents and punctuation", () => {
    expect(normalizeTitle("  Bundestag beschließt: Digital-Gesetz! ")).toBe(normalizeTitle("bundestag beschliesst digital gesetz"));
  });
});

describe("dedupKeys", () => {
  it("prefers guid, then URL, then title", () => {
    const a = dedupKeys({ guid: "https://ex.com/p/1", url: "https://ex.com/p/1?utm_medium=rss", title: "T" }, 1);
    const b = dedupKeys({ guid: null, url: "https://ex.com/p/1", title: "T" }, 2);
    expect(a.guidKey).toBe("g:ex.com/p/1");
    expect(b.guidKey).toBeNull();
    expect(a.urlKey).toBe(b.urlKey);
    const c = dedupKeys({ title: "A long enough headline about databases" }, 3);
    expect(c.urlKey).toBeNull();
    expect(c.titleKey).toBeTruthy();
  });
  it("scopes opaque guids to their source", () => {
    const a = dedupKeys({ guid: "12345", title: "x" }, 1);
    const b = dedupKeys({ guid: "12345", title: "x" }, 2);
    expect(a.dedupHash).not.toBe(b.dedupHash);
  });
  it("does not build a title key for short generic titles", () => {
    expect(dedupKeys({ title: "Live updates" }, 1).titleKey).toBeNull();
  });
  it("is stable for the same entry", () => {
    const e = { guid: "abc", url: "https://x.com/1", title: "Hello" };
    expect(dedupKeys(e, 1)).toEqual(dedupKeys(e, 1));
  });
});

describe("findDuplicate", () => {
  const stored = (id: number, e: Parameters<typeof dedupKeys>[0], src: number): ExistingKeys => ({ id, ...dedupKeys(e, src) });

  it("matches the same guid", () => {
    const existing = [stored(1, { guid: "https://hn.com/item?id=1", url: "https://a.com/x", title: "Story one here and there" }, 1)];
    expect(findDuplicate(dedupKeys({ guid: "https://hn.com/item?id=1", url: null, title: "Changed" }, 1), existing)?.id).toBe(1);
  });
  it("matches the same story from another source by normalized URL", () => {
    const existing = [stored(7, { guid: "https://news.ycombinator.com/item?id=9", url: "https://blog.dev/post/", title: "Postgres 18 released" }, 1)];
    const other = dedupKeys({ guid: "tc-555", url: "https://www.blog.dev/post?utm_source=tc", title: "Postgres 18 is out" }, 2);
    expect(findDuplicate(other, existing)?.id).toBe(7);
  });
  it("matches the same headline from another source by title hash", () => {
    const existing = [stored(3, { guid: "a-1", url: "https://a.com/1", title: "EU agrees rules for cross-border holdings" }, 1)];
    const other = dedupKeys({ guid: "b-1", url: "https://b.com/9", title: "EU agrees rules for cross border holdings." }, 2);
    expect(findDuplicate(other, existing)?.id).toBe(3);
  });
  it("keeps different stories apart", () => {
    const existing = [stored(3, { guid: "a-1", url: "https://a.com/1", title: "EU agrees rules for cross-border holdings" }, 1)];
    expect(findDuplicate(dedupKeys({ guid: "a-2", url: "https://a.com/2", title: "Something else entirely new" }, 1), existing)).toBeUndefined();
  });
});

describe("backoffMinutes", () => {
  it("doubles and caps at 6 hours", () => {
    expect([1, 2, 3, 4].map(backoffMinutes)).toEqual([2, 4, 8, 16]);
    expect(backoffMinutes(20)).toBe(360);
  });
});

describe("feedSummary", () => {
  it("strips HTML and Hacker News boilerplate", () => {
    expect(feedSummary('<p>Article URL: <a href="https://x.com">https://x.com</a></p><p>Comments URL: https://hn/1</p>')).toBeNull();
    expect(feedSummary("<p>Hello &amp; <b>world</b></p>")).toBe("Hello & world");
  });
});
