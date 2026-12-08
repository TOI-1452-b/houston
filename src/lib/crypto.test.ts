import { describe, expect, it, beforeAll } from "vitest";
import { decrypt, encrypt, sha256, safeEqual } from "./crypto";

describe("crypto", () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY ??= "test-key";
  });

  it("round-trips encrypted values", () => {
    const c = encrypt("sk-ant-secret");
    expect(c).not.toContain("secret");
    expect(decrypt(c)).toBe("sk-ant-secret");
  });

  it("hashes and compares", () => {
    expect(sha256("a")).toHaveLength(64);
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
  });
});
