import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/settings", () => ({ SECRET_SETTING_KEYS: new Set(["anthropic.apiKey"]) }));
import { redact } from "./guardrails";

describe("redact", () => {
  it("drops secret-looking keys at any depth", () => {
    const out = redact({ name: "x", apiKey: "k", nested: [{ password: "p", ok: 1 }], "anthropic.apiKey": "s" });
    expect(out).toEqual({ name: "x", nested: [{ ok: 1 }] });
  });
});
