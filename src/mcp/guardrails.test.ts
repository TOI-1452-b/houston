import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/settings", () => ({ SECRET_SETTING_KEYS: new Set(["anthropic.apiKey"]) }));
import { rateLimit, redact, resetRateLimit, resolveRef, scrubSecrets, toolPolicyViolation, RATE_LIMIT_PER_MINUTE } from "./guardrails";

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
