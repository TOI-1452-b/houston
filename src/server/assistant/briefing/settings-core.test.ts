import { describe, expect, it } from "vitest";
import { DEFAULT_BRIEFING_SETTINGS, effectiveCategories, estimateCostUsd, estimateDurationSec, fillPrompt, normalizeBriefingSettings } from "./settings-core";

describe("briefing settings", () => {
  it("normalizes and clamps stored values", () => {
    const s = normalizeBriefingSettings({ engine: "nope", lengthSec: 45, speed: 9, language: "de", categories: { news: false, bogus: true } });
    expect(s.engine).toBe("browser");
    expect(s.lengthSec).toBe(60);
    expect(s.speed).toBe(1.5);
    expect(s.language).toBe("de");
    expect(s.categories.news).toBe(false);
    expect(s.categories).not.toHaveProperty("bogus");
    expect(normalizeBriefingSettings(null)).toEqual(DEFAULT_BRIEFING_SETTINGS);
  });

  it("only uses categories whose widget is on the dashboard, but keeps the stored choice", () => {
    const s = normalizeBriefingSettings({ categories: { notes: true } });
    expect(effectiveCategories(s, new Set(["news", "projects"]))).toEqual(["news", "projects"]);
    expect(s.categories.notes).toBe(true);
    expect(effectiveCategories(s, new Set(["news", "notes"]))).toEqual(["news", "notes"]);
  });

  it("fills prompt variables", () => {
    expect(fillPrompt("{name} {today} {time} {categories} {name}", { name: "L", today: "Tue", time: "14:31", categories: "News" })).toBe("L Tue 14:31 News L");
  });

  it("estimates duration and cost", () => {
    expect(estimateDurationSec("one two three four five", 1)).toBe(2);
    expect(estimateCostUsd("claude-haiku-5-5", 1_000_000, 0, "browser", 100)).toBe(0.1);
    expect(estimateCostUsd("claude-haiku-5-5", 0, 0, "openai", 60)).toBeCloseTo(0.015);
    expect(estimateCostUsd("claude-haiku-5-5", 0, 0, "openai", 120)).toBeCloseTo(0.03);
  });

  it("migrates a retired engine value: browser, or openai when an OpenAI key exists", () => {
    const old = { engine: "retired-engine", voice: "21m00Tcm4TlvDq8ikWAM", language: "de" };
    expect(normalizeBriefingSettings(old)).toMatchObject({ engine: "browser", voice: "", language: "de" });
    expect(normalizeBriefingSettings(old, { openaiKey: true })).toMatchObject({ engine: "openai", voice: "" });
    expect(normalizeBriefingSettings({}, { openaiKey: true }).engine).toBe("browser");
  });

  it("keeps only known OpenAI voices", () => {
    expect(normalizeBriefingSettings({ engine: "openai", voice: "coral" }).voice).toBe("coral");
    expect(normalizeBriefingSettings({ engine: "openai", voice: "Samantha" }).voice).toBe("");
    expect(normalizeBriefingSettings({ engine: "browser", voice: "Samantha" }).voice).toBe("Samantha");
  });
});
