import { describe, expect, it } from "vitest";
import {
  ScoreParseError,
  buildSystemPrompt,
  chunk,
  finalScore,
  modelId,
  muteFor,
  parseScoreResponse,
  prefilter,
  startOfDay,
  strengthFor,
  tierFor,
  type Rule,
} from "./scoring-core";

const rules: Rule[] = [
  { id: 1, name: "My stack + security", matchTerms: "postgres, docker, next.js, CVE", weight: 2, active: true },
  { id: 2, name: "Deadlines for my ventures", matchTerms: "deadline, grant", weight: 1.6, active: true },
  { id: 3, name: "Regulation", matchTerms: "EU, regulation", weight: 1.3, active: true },
  { id: 4, name: "Off rule", matchTerms: "anything", weight: 3, active: false },
];
const names = rules.filter((r) => r.active).map((r) => r.name);

describe("parseScoreResponse", () => {
  it("parses the structured {items: [...]} reply", () => {
    const text = JSON.stringify({
      items: [
        { id: 1, score: 91, matched_rule: "My stack + security", reason: "CVE in Postgres", one_line_summary: "Postgres patches a CVE." },
        { id: 2, score: 12, matched_rule: null, reason: "Opinion", one_line_summary: "An essay." },
      ],
    });
    const out = parseScoreResponse(text, [1, 2], names);
    expect(out).toEqual([
      { id: 1, score: 91, matchedRule: "My stack + security", reason: "CVE in Postgres", oneLineSummary: "Postgres patches a CVE." },
      { id: 2, score: 12, matchedRule: null, reason: "Opinion", oneLineSummary: "An essay." },
    ]);
  });

  it("accepts a bare array inside a code fence with text around it", () => {
    const text = 'Here you go:\n```json\n[{"id": 5, "score": "70", "matched_rule": "regulation", "reason": "r", "one_line_summary": "s"}]\n```';
    const [r] = parseScoreResponse(text, [5], names);
    expect(r.score).toBe(70);
    expect(r.matchedRule).toBe("Regulation"); // case-insensitive, mapped to the stored name
  });

  it("clamps scores, drops unknown ids and duplicates, nulls unknown rules", () => {
    const text = JSON.stringify({
      items: [
        { id: 1, score: 150, matched_rule: "Made up", reason: "", one_line_summary: "" },
        { id: 1, score: 10, matched_rule: null, reason: "", one_line_summary: "" },
        { id: 99, score: 50, matched_rule: null, reason: "", one_line_summary: "" },
        { id: 2, score: -5, matched_rule: null, reason: "", one_line_summary: "" },
      ],
    });
    const out = parseScoreResponse(text, [1, 2], names);
    expect(out.map((o) => [o.id, o.score, o.matchedRule])).toEqual([
      [1, 100, null],
      [2, 0, null],
    ]);
  });

  it("throws on invalid JSON so the caller can retry", () => {
    expect(() => parseScoreResponse("Sorry, I can't do that.", [1], names)).toThrow(ScoreParseError);
    expect(() => parseScoreResponse('{"items": [{"id": 1, "score":', [1], names)).toThrow(ScoreParseError);
  });

  it("throws when the reply has no usable entries", () => {
    expect(() => parseScoreResponse('{"items": [{"id": 42, "score": 5}]}', [1], names)).toThrow(ScoreParseError);
    expect(() => parseScoreResponse('{"foo": 1}', [1], names)).toThrow(ScoreParseError);
  });
});

describe("finalScore and tierFor", () => {
  it("multiplies by the matched rule weight and caps at 100", () => {
    expect(finalScore(45, "My stack + security", rules)).toBe(90);
    expect(finalScore(80, "My stack + security", rules)).toBe(100);
    expect(finalScore(50, "Regulation", rules)).toBe(65);
    expect(finalScore(50, null, rules)).toBe(50);
    expect(finalScore(50, "Off rule", rules)).toBe(50); // inactive rule has no weight
  });
  it("assigns tiers by threshold and the important floor", () => {
    expect(tierFor(80, 80)).toBe("urgent");
    expect(tierFor(79, 80)).toBe("important");
    expect(tierFor(60, 80)).toBe("important");
    expect(tierFor(59, 80)).toBe("normal");
    expect(tierFor(55, 50)).toBe("urgent");
  });
});

describe("prefilter", () => {
  it("matches active rule terms on word boundaries", () => {
    expect(prefilter({ title: "Critical CVE in Postgres", summary: null }, rules)).toEqual(["My stack + security"]);
    expect(prefilter({ title: "New neural network", summary: "Europe" }, rules)).toEqual([]);
    expect(prefilter({ title: "EU passes AI regulation", summary: "grant deadline" }, rules)).toEqual([
      "Deadlines for my ventures",
      "Regulation",
    ]);
    expect(prefilter({ title: "Upgrading to Next.js 17", summary: null }, rules)).toEqual(["My stack + security"]);
    expect(prefilter({ title: "anything", summary: null }, rules)).toEqual([]);
  });
});

describe("misc", () => {
  it("chunks into batches of 20", () => {
    expect(chunk(Array.from({ length: 45 }, (_, i) => i)).map((c) => c.length)).toEqual([20, 20, 5]);
  });
  it("maps model choice to model ids", () => {
    expect(modelId("haiku")).toBe("claude-haiku-5-5");
    expect(modelId("sonnet")).toBe("claude-sonnet-5-5");
    expect(modelId("other")).toBe("claude-haiku-5-5");
  });
  it("puts prompt and active rules in the system prompt", () => {
    const p = buildSystemPrompt("I run Postgres.", rules);
    expect(p).toContain("I run Postgres.");
    expect(p).toContain('"Regulation" (weight ×1.3)');
    expect(p).not.toContain("Off rule");
  });
  it("computes the start of day in a time zone", () => {
    const now = new Date("2026-12-08T23:30:00Z"); // 00:30 on Dec 9 in Berlin (UTC+1)
    expect(startOfDay(now, "Europe/Berlin").toISOString()).toBe("2026-12-08T23:00:00.000Z");
    expect(startOfDay(now, "UTC").toISOString()).toBe("2026-12-08T00:00:00.000Z");
  });
});

describe("mute and scope rules", () => {
  const scoped: Rule[] = [
    { id: 10, name: "Crypto", matchTerms: "bitcoin, crypto", weight: 1, active: true, kind: "mute" },
    { id: 11, name: "Tech stack", matchTerms: "postgres", weight: 2, active: true, kind: "boost", scopeCategory: "tech" },
    { id: 12, name: "HN only", matchTerms: "launch", weight: 1.5, active: true, kind: "boost", scopeSourceId: 7 },
    { id: 13, name: "Old mute", matchTerms: "sports", weight: 1, active: false, kind: "mute" },
  ];

  it("mutes matching items and ignores inactive mutes", () => {
    expect(muteFor({ title: "Bitcoin hits a record", summary: null }, scoped)).toBe("Crypto");
    expect(muteFor({ title: "Sports results", summary: null }, scoped)).toBeNull();
    expect(muteFor({ title: "Postgres 18", summary: null }, scoped)).toBeNull();
  });

  it("keeps mute rules out of the boost pre-filter and the prompt", () => {
    expect(prefilter({ title: "Crypto and Postgres", summary: null, category: "tech" }, scoped)).toEqual(["Tech stack"]);
    const prompt = buildSystemPrompt("base", scoped, new Map([[7, "Hacker News"]]));
    expect(prompt).not.toContain("Crypto");
    expect(prompt).toContain('"Tech stack" (weight ×2): postgres [only for category tech]');
    expect(prompt).toContain("[only for source Hacker News]");
  });

  it("applies a scoped boost only to items in scope", () => {
    expect(prefilter({ title: "Postgres 18", summary: null, category: "world" }, scoped)).toEqual([]);
    expect(finalScore(40, "Tech stack", scoped, { category: "tech", sourceId: 1 })).toBe(80);
    expect(finalScore(40, "Tech stack", scoped, { category: "world", sourceId: 1 })).toBe(40);
    expect(finalScore(40, "HN only", scoped, { category: "tech", sourceId: 7 })).toBe(60);
    expect(finalScore(40, "HN only", scoped, { category: "tech", sourceId: 8 })).toBe(40);
  });

  it("never applies a mute rule as a weight", () => {
    expect(finalScore(50, "Crypto", scoped)).toBe(50);
  });

  it("maps stored weights to the nearest strength", () => {
    expect(strengthFor(1)).toBe("low");
    expect(strengthFor(1.3)).toBe("low");
    expect(strengthFor(1.5)).toBe("normal");
    expect(strengthFor(1.6)).toBe("normal");
    expect(strengthFor(2)).toBe("high");
    expect(strengthFor(5)).toBe("high");
  });
});
