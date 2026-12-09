import { describe, expect, it } from "vitest";
import { explainAuthError, retryAfterOf, WRONG_LOGIN } from "./auth-errors";

describe("explainAuthError (VITA-152)", () => {
  it("never says which of email or password was wrong", () => {
    for (const e of [
      { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
      { code: "INVALID_USERNAME_OR_PASSWORD", status: 401 },
      { code: "USER_NOT_FOUND", status: 404 },
      { status: 401, message: "Invalid password" },
    ])
      expect(explainAuthError(e)).toBe(WRONG_LOGIN);
  });

  it("explains verification, rate limit and closed setup login with a next step", () => {
    expect(explainAuthError({ code: "EMAIL_NOT_VERIFIED", status: 403 })).toMatch(/verification email/);
    expect(explainAuthError({ status: 429 })).toMatch(/Too many attempts/);
    expect(explainAuthError({ status: 403, message: "The setup login is closed. Restart …" })).toMatch(
      /Restart the container/,
    );
  });

  it("maps code errors", () => {
    expect(explainAuthError({ code: "INVALID_OTP", status: 400 })).toMatch(/doesn't match/);
    expect(explainAuthError({ code: "OTP_EXPIRED", status: 400 })).toMatch(/expired/);
    expect(explainAuthError({ code: "TOO_MANY_ATTEMPTS", status: 403 })).toMatch(/new email/);
  });

  it("reads the retry header", () => {
    expect(retryAfterOf(new Response(null, { headers: { "x-retry-after": "7" } }))).toBe(7);
    expect(retryAfterOf(new Response(null))).toBeUndefined();
  });
});
