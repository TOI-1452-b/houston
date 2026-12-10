import { describe, expect, it } from "vitest";
import { urgentLine, attentionSentence, type AttentionItem } from "./layout-model";

// Layout math: see grid.test.ts.

describe("urgentLine", () => {
  it("words the urgent count", () => {
    expect(urgentLine(0)).toBe("Nothing needs you right now.");
    expect(urgentLine(1)).toBe("One thing needs you.");
    expect(urgentLine(3)).toBe("Three things need you.");
    expect(urgentLine(14)).toBe("14 things need you.");
  });
});

describe("attentionSentence", () => {
  const it3: AttentionItem[] = [
    { key: "news", n: 2, one: "urgent news item", many: "urgent news items", href: "/news" },
    { key: "projects", n: 1, one: "project at risk", many: "projects at risk", href: "/projects" },
    { key: "mail", n: 0, one: "unanswered email", many: "unanswered emails", href: "/mail" },
    { key: "reminders", n: 1, one: "overdue reminder", many: "overdue reminders", href: "/reminders" },
  ];
  it("names every non-zero thing with its count", () => {
    expect(attentionSentence(it3)).toBe("2 urgent news items, 1 project at risk and 1 overdue reminder need you.");
  });
  it("uses the singular for exactly one thing", () => {
    expect(attentionSentence([{ ...it3[1] }])).toBe("1 project at risk needs you.");
    expect(attentionSentence([{ ...it3[0] }])).toBe("2 urgent news items need you.");
  });
  it("says nothing needs you when all are zero", () => {
    expect(attentionSentence(it3.map((i) => ({ ...i, n: 0 })))).toBe("Nothing needs you right now.");
  });
});
