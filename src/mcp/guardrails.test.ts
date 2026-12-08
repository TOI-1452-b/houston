import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/settings", () => ({ SECRET_SETTING_KEYS: new Set(["anthropic.apiKey", "openai.apiKey"]) }));
import {
  absolutizeLinks,
  isSecretEnvName,
  isSecretSettingKey,
  rateLimit,
  redact,
  RefError,
  requireRef,
  resetRateLimit,
  resolveRef,
  scrubSecrets,
  toolPolicyViolation,
  RATE_LIMIT_PER_MINUTE,
} from "./guardrails";

describe("redact", () => {
  it("drops secret-looking keys at any depth", () => {
    const out = redact({ name: "x", apiKey: "k", nested: [{ password: "p", ok: 1 }], "anthropic.apiKey": "s", mcpToken: "t" });
    expect(out).toEqual({ name: "x", nested: [{ ok: 1 }] });
  });
});

describe("scrubSecrets", () => {
  it("replaces secret values hidden under harmless keys", () => {
    expect(scrubSecrets('{"note":"my key is sk-ant-123456"}', ["sk-ant-123456"])).toBe('{"note":"my key is [redacted]"}');
  });
});

describe("toolPolicyViolation", () => {
  it("rejects rotate_* tools and secret inputs", () => {
    expect(toolPolicyViolation({ name: "rotate_mcp_token", input: {} })).toMatch(/rotate/);
    expect(toolPolicyViolation({ name: "update_settings", input: { apiKey: 1 } })).toMatch(/secret/);
    expect(toolPolicyViolation({ name: "update_settings", input: { name: 1 } })).toBeNull();
  });
});

describe("resolveRef", () => {
  const rows = [
    { id: 1, name: "TT Combinator" },
    { id: 2, name: "TT Atlas" },
    { id: 3, name: "Houston" },
  ];
  it("accepts ids and unique names", () => {
    expect(resolveRef(3, rows, "project")).toMatchObject({ ok: true, item: { id: 3 } });
    expect(resolveRef("tt combinator", rows, "project")).toMatchObject({ ok: true, item: { id: 1 } });
    expect(resolveRef("hous", rows, "project")).toMatchObject({ ok: true, item: { id: 3 } });
  });
  it("returns candidates for ambiguous names", () => {
    const r = resolveRef("TT", rows, "project");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.candidates?.map((c) => c.id)).toEqual([1, 2]);
  });
});

describe("rateLimit", () => {
  it("allows 60 calls per minute", () => {
    resetRateLimit();
    const t = 1_000_000;
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i++) expect(rateLimit(t)).toBe(0);
    expect(rateLimit(t + 1000)).toBeGreaterThan(0);
    expect(rateLimit(t + 60_001)).toBe(0);
  });
});

describe("requireRef", () => {
  const rows = [
    { id: 1, name: "TT Combinator" },
    { id: 2, name: "TT Combinator v2" },
    { id: 3, name: "Atlas" },
  ];
  it("accepts ids and exact names, throws RefError with candidates on ambiguity", () => {
    expect(requireRef(3, rows, "project").id).toBe(3);
    expect(requireRef("tt combinator", rows, "project").id).toBe(1);
    try {
      requireRef("TT", rows, "project");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RefError);
      expect((e as RefError).candidates.map((c) => c.id)).toEqual([1, 2]);
    }
  });
});

describe("absolutizeLinks", () => {
  it("makes nested dashboard links absolute and leaves others alone", () => {
    const out = absolutizeLinks(
      { items: [{ id: 1, link: "/reading?book=1&page=142" }], link: "https://example.com/x", at: new Date(0), url: "/not-a-link" },
      "https://cc.test",
    );
    expect(out).toEqual({ items: [{ id: 1, link: "https://cc.test/reading?book=1&page=142" }], link: "https://example.com/x", at: new Date(0), url: "/not-a-link" });
  });
});

describe("secrets denylist", () => {
  it("covers the OpenAI TTS key (setting and env)", () => {
    expect(isSecretSettingKey("openai.apiKey")).toBe(true);
    expect(isSecretEnvName("OPENAI_API_KEY")).toBe(true);
    expect(redact({ engine: "openai", "openai.apiKey": "sk-x", openaiApiKey: "sk-y" })).toEqual({ engine: "openai" });
  });
});
