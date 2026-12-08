import { describe, expect, it } from "vitest";
import { htmlToText, sanitizeMailHtml } from "./sanitize";

describe("HTML sanitizing", () => {
  it("removes scripts, handlers and forms", () => {
    const { html } = sanitizeMailHtml('<p onclick="x()">Hi</p><script>alert(1)</script><form><input name=a></form><a href="javascript:evil()">x</a>');
    expect(html).not.toMatch(/script|onclick|<form|<input|javascript:/i);
    expect(html).toContain("Hi");
  });
  it("detects remote images and keeps data: images", () => {
    expect(sanitizeMailHtml('<img src="https://track.er/p.gif">').hasRemoteImages).toBe(true);
    expect(sanitizeMailHtml('<div style="background:url(https://x/y.png)">a</div>').hasRemoteImages).toBe(true);
    expect(sanitizeMailHtml('<img src="data:image/png;base64,AAAA">').hasRemoteImages).toBe(false);
  });
  it("opens links in a new tab without opener", () => {
    expect(sanitizeMailHtml('<a href="https://x.com">x</a>').html).toMatch(/target="_blank".*rel="noopener/);
  });
  it("turns HTML into text", () => {
    expect(htmlToText("<p>Hello</p><ul><li>a</li><li>b</li></ul>&amp; more")).toBe("Hello\n• a\n• b\n& more");
  });
});
