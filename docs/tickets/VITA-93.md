# VITA-93 · Authentication with Better Auth (single owner, verified email)

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. Works together with the setup ticket (wizard, bootstrap `admin`).

## Goal

Secure login for exactly one person, built on **Better Auth**, with the email verified before the dashboard opens.

## Setup

* Better Auth with the Drizzle adapter (or Prisma, same as the ORM), tables via its CLI migrations
* `BETTER_AUTH_SECRET` from the Coolify magic variable, base URL and trusted origin from `SERVICE_FQDN_WEB_3000`
* `emailAndPassword`: enabled, `requireEmailVerification: true`, min length 12, max 128
* `emailVerification`: `sendOnSignUp`, `autoSignInAfterVerification`; mails go through the SMTP service from the setup wizard
* Password reset by email (`sendResetPassword`), link valid 1 h
* **Username plugin** only for the bootstrap account `admin` from `db:seed`
* Sessions: 30 days, cookie `httpOnly`, `secure`, `sameSite=lax`; built-in rate limiting on
* Optional later in Settings: `twoFactor` plugin (TOTP) and `passkey` plugin

## Single owner

* Sign-up is closed once an owner exists (hook on sign-up returns 403); there is no sign-up page
* Middleware: no session → `/login`; owner not verified → `/setup` step 3; bootstrap user → only `/setup`
* `/mcp` does not use sessions. It uses its own MCP token, generated at the end of setup, stored as a hash, shown once, rotatable on the Settings page

## Acceptance criteria

- [ ] Login page in the dashboard style (email, password, "Forgot password")
- [ ] A second account can't be created by any route
- [ ] Unverified owner cannot reach the dashboard
- [ ] Password reset mail arrives and works once
- [ ] All pages and `/api/*` need a session; `/mcp` needs the MCP token
- [ ] Logout in the header menu; "Sign out everywhere" on the Settings page
