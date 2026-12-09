import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/settings", () => ({ getSetting: vi.fn(), hasSetting: vi.fn(), setSetting: vi.fn() }));

const { explainSmtpError, validateSmtp } = await import("./mail");

const custom = { provider: "custom" as const, host: "relay.lan", port: 25, secure: false, from: "cc@example.com" };

describe("validateSmtp (VITA-152: optional SMTP auth)", () => {
  it("accepts a custom relay without user and password", () => {
    expect(validateSmtp({ ...custom, user: "", password: "" })).toBeNull();
  });
  it("needs both or neither of user and password", () => {
    expect(validateSmtp({ ...custom, user: "me", password: "" })).toMatch(/password/);
    expect(validateSmtp({ ...custom, user: "", password: "x" })).toMatch(/user/);
  });
  it("still requires the secret for Resend and Gmail", () => {
    expect(validateSmtp({ ...custom, provider: "resend", user: "resend", password: "" })).toMatch(/Resend API key/);
    expect(validateSmtp({ ...custom, provider: "gmail", user: "a@gmail.com", password: "" })).toMatch(/app password/);
  });
});

describe("explainSmtpError", () => {
  it("says what to check and keeps the server text", () => {
    const msg = explainSmtpError(
      { code: "ECONNREFUSED", message: "connect ECONNREFUSED ::1:1126" },
      {
        provider: "custom",
        host: "localhost",
        port: 1126,
      },
    );
    expect(msg).toMatch(/Couldn't connect to localhost:1126/);
    expect(msg).toMatch(/Server said: connect ECONNREFUSED/);
    expect(explainSmtpError({ code: "EAUTH", message: "535" }, { provider: "gmail", host: "", port: 465 })).toMatch(
      /app password/,
    );
  });
});
