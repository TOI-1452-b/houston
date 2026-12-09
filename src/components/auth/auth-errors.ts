// User-facing copy for Better Auth errors (VITA-152). Never says which of email or password was
// wrong, and every message says what to do next.

export type AuthErr = { code?: string; message?: string; status?: number } | null | undefined;

export const WRONG_LOGIN = "That email and password don't match. Check both and try again.";
export const OFFLINE = "Can't reach Command Center. Check your connection and try again.";

export function explainAuthError(e: AuthErr, retryAfter?: number): string {
  if (!e) return "";
  // Our own hook errors may arrive without a code (Better Auth keeps only the message): match the text too.
  const code = e.code ?? (/setup login is closed/i.test(e.message ?? "") ? "SETUP_WINDOW_CLOSED" : "");
  if (e.status === 429)
    return retryAfter
      ? `Too many attempts. Try again in ${retryAfter} s.`
      : "Too many attempts. Wait a moment and try again.";
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "INVALID_USERNAME_OR_PASSWORD":
    case "INVALID_EMAIL":
    case "INVALID_PASSWORD":
    case "CREDENTIAL_ACCOUNT_NOT_FOUND":
    case "USER_NOT_FOUND":
      return WRONG_LOGIN;
    case "EMAIL_NOT_VERIFIED":
      return "This email isn't verified yet. Open the link in the verification email, or finish setup with the setup login.";
    case "SETUP_WINDOW_CLOSED":
      return "The setup login has closed. Restart the container, then sign in again.";
    case "INVALID_CODE":
    case "INVALID_TWO_FACTOR_CODE":
    case "INVALID_BACKUP_CODE":
    case "INVALID_OTP":
      return "That code doesn't match. Check it and try again.";
    case "OTP_EXPIRED":
      return "This code has expired. Send a new email to get a fresh one.";
    case "TOO_MANY_ATTEMPTS":
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
      return "Too many wrong codes. Send a new email to get a fresh code.";
    case "INVALID_TOKEN":
      return "This link is invalid, expired or already used. Request a new one.";
    case "PASSWORD_TOO_SHORT":
      return "Use at least 12 characters.";
    case "PASSWORD_TOO_LONG":
      return "Use 128 characters at most.";
  }
  if (e.status === 401) return WRONG_LOGIN;
  if (!e.status || e.status === 0) return OFFLINE;
  if (e.status >= 500) return "Something went wrong on the server. Try again in a moment.";
  return e.message ? e.message.replace(/\.?$/, ".") : "That didn't work. Try again.";
}

/** Seconds from Better Auth's `X-Retry-After` header (rate limit), if present. */
export function retryAfterOf(res: Response | undefined): number | undefined {
  const v = Number(res?.headers.get("x-retry-after"));
  return Number.isFinite(v) && v > 0 ? Math.ceil(v) : undefined;
}
