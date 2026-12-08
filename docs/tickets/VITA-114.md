# VITA-114 · Open-source setup: one-click Coolify deploy, zero env vars, first-run setup wizard

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center` (public on GitHub). Private project, not VITA.

## Goal

Anyone can deploy Command Center on Coolify from the public GitHub repo **without typing a single env var or key in the Coolify UI**. Everything else happens in a setup wizard in the browser, the way established self-hosted tools do it (Portainer, n8n, Plausible).

## Deploy (what the user does)

1. Coolify → New resource → Public repository → paste the GitHub URL → build pack **Docker Compose** → Deploy.
2. Open the domain Coolify assigns. The app redirects to `/setup`.

That's it. No `.env`, no keys in Coolify.

## How zero-env works

* `Dockerfile` (multi-stage, Next.js standalone output, non-root user, healthcheck on `/api/health`). The same image runs `web` and `worker` (different command).
* `docker-compose.yml` at repo root with `web`, `worker`, `postgres` (17, pinned), `rustfs` (pinned, see storage ticket). Only `web` gets a public domain.
* All secrets come from **Coolify magic variables**, generated on first deploy and kept across redeploys:
  * `SERVICE_FQDN_WEB_3000` → public URL, Better Auth base URL and trusted origin
  * `SERVICE_PASSWORD_POSTGRES`, `SERVICE_USER_POSTGRES` → database
  * `SERVICE_USER_RUSTFS`, `SERVICE_PASSWORD_RUSTFS` → object storage
  * `SERVICE_BASE64_64_AUTH` → `BETTER_AUTH_SECRET`
  * `SERVICE_BASE64_64_ENCRYPTION` → key that encrypts settings in the DB (SMTP password, Anthropic key)
* Everything else (mail, Anthropic key, time zone, name) is set in the wizard or on the Settings page and stored encrypted in Postgres.
* Local dev and non-Coolify hosts: `pnpm setup:env` writes a `.env` with random values; `.env.example` documents them.

## First start (`db:seed`)

* The container entrypoint runs migrations, then `db:seed`. The seed is idempotent.
* The seed also creates the **default dashboard layout** (desktop + phone) from the flexible-overview ticket, VITA-132: News · Projects / Calendar · Reading · Assistant / Mail · Last 7 days. Calendar and Mail start in their empty "connect" state.
* If no owner exists, the seed creates a **bootstrap account** `admin` **/** `admin` and logs: "Setup open until hh:mm. Open https://…/setup".
* The bootstrap account can **only** open `/setup`. Every other route and API returns 403 for it.
* **Setup window:** 30 minutes after the first start (Portainer-style). After that the bootstrap login is refused; restarting the container opens a new 30-minute window. This stops strangers from claiming a fresh instance.
* A visible banner on `/setup`: "You are using the default login. It will be deleted when setup is done."

## Setup wizard (`/setup`)

1. **Your account:** name, email, password (min 12 characters, strength meter). Creates the owner in Better Auth.
2. **Email delivery** (required, needed for verification and password reset). Plain SMTP via Nodemailer with presets:
   * **Resend** – only the API key; host `smtp.resend.com`, port 465, user `resend` are filled in. Sender address must be on a verified Resend domain.
   * **Gmail** – address + Google app password; host `smtp.gmail.com`, port 465.
   * **Custom SMTP** – host, port, TLS, user, password, sender.
   * "Send test email" must succeed before Next.
3. **Verify your email:** Better Auth sends a verification link (and a 6-digit code as fallback). "Resend email" after 60 s. The wizard waits until verified.
4. **Basics:** time zone (detected from the browser, default `Europe/Berlin`), language, date format.
5. **AI (optional, skippable):** Anthropic API key with "Test". Without it, scoring and summaries are switched off and the UI says so.
6. **Done:** the bootstrap `admin` is deleted, all its sessions are revoked, sign-up is closed for good, the MCP token is generated and shown **once** with the Claude Desktop config snippet. Redirect to the overview.

## Acceptance criteria

- [ ] Fresh Coolify deploy from the public repo works with zero manual env vars (tested on a clean Coolify instance)
- [ ] Redeploy keeps all data and generated secrets
- [ ] `admin` / `admin` works only on `/setup`, only inside the window, and no longer exists after step 6
- [ ] Owner cannot finish setup without a verified email
- [ ] After setup, `/setup` returns 404 and sign-up is impossible
- [ ] Lost password: email reset; no email access: `pnpm cli reset-owner` via the Coolify container terminal
- [ ] Upgrades: pulling a new version runs migrations on boot; README explains backup before upgrade

## Open-source hygiene

- [ ] README with screenshot, "Deploy on Coolify" steps, local dev, architecture, MCP setup
- [ ] LICENSE (MIT recommended), CONTRIBUTING.md, SECURITY.md (how to report), CODE_OF_CONDUCT.md, CHANGELOG.md, issue and PR templates
- [ ] GitHub Actions: lint, typecheck, test, build; on tag push a multi-arch image (`amd64`, `arm64`) to GHCR; compose can use the image instead of building
- [ ] No secrets, personal data or Lenny-specific defaults in the repo (sources and rules seed as generic examples)
- [ ] Renovate or Dependabot for updates
