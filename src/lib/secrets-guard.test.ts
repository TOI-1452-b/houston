import { afterEach, describe, expect, it, vi } from "vitest";
import { assertSafeSecrets, isLocalCompose, secretProblems } from "./secrets-guard";

const STRONG = "Zq3x9Lr0Vt8mWb2Kp7Ns5Hd1Fg6Jc4Ya0Ue9Ri3Ow8Pl";
const good = {
  NODE_ENV: "production",
  APP_URL: "https://houston.example.com",
  BETTER_AUTH_SECRET: STRONG,
  ENCRYPTION_KEY: `${STRONG}-enc`,
  DATABASE_URL: "postgres://u7Hk2:Rf8sLq2Wn5Tz9Xc1Vb6M@postgres:5432/houston",
};
// The compose fallbacks used when Coolify magic variables are missing.
const fallbacks = {
  ...good,
  BETTER_AUTH_SECRET: "dev-only-auth-secret-change-me-0000000000000000",
  ENCRYPTION_KEY: "dev-only-encryption-key-change-me-00000000000000",
  DATABASE_URL: "postgres://houston:houston@postgres:5432/houston",
};

afterEach(() => vi.restoreAllMocks());

describe("secretProblems", () => {
  it("accepts generated values", () => {
    expect(secretProblems({ auth: true }, good)).toEqual([]);
  });

  it("names every variable that uses a compose fallback", () => {
    const p = secretProblems({ auth: true }, fallbacks);
    expect(p).toHaveLength(3);
    expect(p[0]).toMatch(/^BETTER_AUTH_SECRET .*SERVICE_BASE64_64_AUTH/);
    expect(p[1]).toMatch(/^ENCRYPTION_KEY .*SERVICE_BASE64_64_ENCRYPTION/);
    expect(p[2]).toMatch(/^DATABASE_URL .*well-known.*SERVICE_PASSWORD_POSTGRES/);
  });

  it("refuses missing, placeholder and short secrets", () => {
    expect(secretProblems({ auth: true }, { ...good, BETTER_AUTH_SECRET: undefined })[0]).toMatch(/not set/);
    expect(secretProblems({ auth: true }, { ...good, ENCRYPTION_KEY: "change-me" })[0]).toMatch(/well-known/);
    expect(secretProblems({ auth: true }, { ...good, ENCRYPTION_KEY: "x".repeat(40) + "change-me" })[0]).toMatch(/well-known/);
    expect(secretProblems({ auth: true }, { ...good, ENCRYPTION_KEY: "short-but-random-9f2" })[0]).toMatch(/too short/);
  });

  it("refuses weak, missing or unparsable Postgres passwords", () => {
    const db = (url: string | undefined) => secretProblems({ auth: true }, { ...good, DATABASE_URL: url });
    expect(db("postgres://houston:Houston@postgres:5432/houston")[0]).toMatch(/well-known/);
    expect(db("postgres://houston@postgres:5432/houston")[0]).toMatch(/no password/);
    expect(db("postgres://houston:Ab3dE6gH9@postgres:5432/houston")[0]).toMatch(/too short/);
    expect(db("not a url")[0]).toMatch(/not a valid URL/);
    expect(db(undefined)[0]).toMatch(/not set/);
  });

  it("skips BETTER_AUTH_SECRET for the worker", () => {
    expect(secretProblems({ auth: false }, { ...good, BETTER_AUTH_SECRET: undefined })).toEqual([]);
    expect(secretProblems({ auth: false }, fallbacks)).toHaveLength(2);
  });
});

describe("assertSafeSecrets", () => {
  it("throws in production with the compose fallbacks, listing each variable", () => {
    expect(() => assertSafeSecrets({ auth: true }, fallbacks)).toThrow(
      /Refusing to start[\s\S]*BETTER_AUTH_SECRET[\s\S]*ENCRYPTION_KEY[\s\S]*DATABASE_URL/,
    );
  });

  it("passes in production with generated values", () => {
    expect(() => assertSafeSecrets({ auth: true }, good)).not.toThrow();
  });

  it("does nothing outside production (pnpm dev with the houston/houston .env, tests)", () => {
    expect(() => assertSafeSecrets({ auth: true }, { ...fallbacks, NODE_ENV: "development" })).not.toThrow();
    expect(() => assertSafeSecrets({ auth: true }, { ...fallbacks, NODE_ENV: "test" })).not.toThrow();
    expect(() => assertSafeSecrets({ auth: true }, { ...fallbacks, NODE_ENV: undefined })).not.toThrow();
  });

  it("allows the local docker compose override on localhost only", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const local = { ...fallbacks, HOUSTON_LOCAL_COMPOSE: "true", APP_URL: "http://localhost:3000" };
    expect(() => assertSafeSecrets({ auth: true }, local)).not.toThrow();
    expect(() => assertSafeSecrets({ auth: true }, { ...local, APP_URL: "https://houston.example.com" })).toThrow();
    expect(() => assertSafeSecrets({ auth: true }, { ...local, HOUSTON_LOCAL_COMPOSE: "1" })).toThrow();
  });
});

describe("isLocalCompose", () => {
  it("needs the flag and a loopback APP_URL", () => {
    expect(isLocalCompose({ HOUSTON_LOCAL_COMPOSE: "true", APP_URL: "http://127.0.0.1:3000" })).toBe(true);
    expect(isLocalCompose({ HOUSTON_LOCAL_COMPOSE: "true", APP_URL: "http://localhost.evil.com" })).toBe(false);
    expect(isLocalCompose({ HOUSTON_LOCAL_COMPOSE: "true" })).toBe(false);
    expect(isLocalCompose({ APP_URL: "http://localhost:3000" })).toBe(false);
  });
});
