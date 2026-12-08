import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./Markdown";

describe("renderMarkdown (task descriptions)", () => {
  it("renders markdown and opens external links in a new tab", () => {
    const html = renderMarkdown("**Bold** [docs](https://example.com)\n\n- a\n- b");
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">docs</a>');
    expect(html).toContain("<li>a</li>");
  });
  it("escapes raw HTML and drops script links", () => {
    const html = renderMarkdown('<script>alert(1)</script> [x](javascript:alert(1)) <img src=x onerror=alert(1)>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(renderMarkdown("see [x](javascript:alert(1))")).not.toContain("href");
  });
});
