import { describe, expect, it } from "vitest";
import { renderMarkdown, toggleTaskItem } from "./Markdown";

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
  it("renders task items as enabled, numbered checkboxes without a bullet", () => {
    const html = renderMarkdown("- [ ] a\n- [x] b");
    expect(html).not.toContain("disabled");
    expect(html).toContain('data-task="0"');
    expect(html).toContain('data-task="1" checked');
    expect(html).toContain('class="md-task"');
    expect(renderMarkdown("- [ ] c")).toContain('data-task="0"');
  });
  it("toggles the n-th task item in the source, skipping code fences", () => {
    const src = "intro\n- [ ] one\n```\n- [ ] not a task\n```\n* [x] two\n1. [ ] three";
    expect(toggleTaskItem(src, 0)).toContain("- [x] one");
    expect(toggleTaskItem(src, 1)).toContain("* [ ] two");
    expect(toggleTaskItem(src, 2)).toContain("1. [x] three");
    expect(toggleTaskItem(src, 2)).toContain("```\n- [ ] not a task");
  });
});
