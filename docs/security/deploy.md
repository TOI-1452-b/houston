# Security audit: deployment config and dependencies (Coolify)

Scope: `Dockerfile`, `docker-compose.yml`, `docker-compose.image.yml`, `docker-compose.override.yml`,
`docker-compose.dev.yml`, `scripts/start-web.mjs`, `scripts/setup-env.mjs`, `.env.example`,
`next.config.ts`, `src/proxy.ts`, `src/instrumentation.ts`, logging in web and worker, dependencies,
`.github/`, `.gitignore` / `.dockerignore`, git history.
Date: 2026-12-12, branch `claude/sec-deploy-d67efa` (based on `cfa4cee`).
Method and severity scale: Anthropic `security-review` (High = directly exploitable; Medium = needs a
specific condition but has significant impact; Low = defence in depth). No app code or config was changed.

Live checks: a production build (`pnpm build`) was run and the standalone server started on
`127.0.0.1:3317` with throwaway secrets and an unreachable DB, to read real response headers,
error bodies and the static output. Port 3000/3200 and the `houston-prodtest-*` containers were not touched.

## Summary

| ID | Severity | Title |
| -- | -- | -- |
| SEC-DEP-1 | Medium — **fixed** | No production guard for `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY` and the Postgres password fallbacks |
| SEC-DEP-2 | Low | No HTTP security headers (CSP, HSTS, frame-ancestors, nosniff, Referrer-Policy, Permissions-Policy) |
| SEC-DEP-3 | Low | `X-Powered-By: Next.js` is sent (`poweredByHeader` not disabled) |
| SEC-DEP-4 | Low | `docker-compose.override.yml` publishes `web` on host port 3000 for any plain `docker compose up` |
| SEC-DEP-5 | Low | Proton Bridge runs as root and falls back to an empty keychain passphrase |
| SEC-DEP-6 | Low | Mutable image and action references (`latest`, tags instead of digests / SHAs) |
| SEC-DEP-7 | Low | `.backups/` and `compose.*.local.yml` are ignored only in the local `.git/info/exclude`, not in `.gitignore` |
| SEC-DEP-8 | Info | `docker-compose.image.yml` lacks `RUSTFS_CONSOLE_ENABLE=false`, the RustFS health check and the proton profile |
| SEC-DEP-9 | Info | `pnpm audit --prod`: one moderate advisory (esbuild, dev-server only, not in the runtime image) |

No High findings. Things checked and found OK are listed at the end.

---

## SEC-DEP-1 — No production guard for auth/encryption secrets and the Postgres password (Medium) — FIXED

> **Status: fixed.** `src/lib/secrets-guard.ts` (`assertSafeSecrets`) runs at web start
> (`src/instrumentation.ts`) and worker start (`worker/index.ts`) when `NODE_ENV=production`. It
> refuses to start, naming each variable and the Coolify magic variable to set, when any of these holds:
> - `BETTER_AUTH_SECRET` (web only) or `ENCRYPTION_KEY` is missing, a published fallback, contains
>   `dev-only`/`change-me`, or is shorter than 32 characters;
> - the `DATABASE_URL` password is missing, a well-known one (`houston`, `postgres`, …) or shorter than 16 characters.
>
> Both processes log the problems and exit with code 1. The web server used to keep listening and
> answer 500 when the instrumentation hook threw, and the RustFS guard did the same; it now exits too.
> The worker now also runs the existing RustFS check. Checked live on the production build: web and
> worker exit with the compose fallbacks and list each variable; the local-compose path on
> `localhost` starts and `/api/health` answers 200. Local dev and tests (`NODE_ENV` ≠ production)
> are not affected, including the main `.env` with `houston/houston`. The local `docker compose up`
> keeps working: `docker-compose.override.yml` sets `HOUSTON_LOCAL_COMPOSE=true`, which skips the
> check, but only while `APP_URL` is `localhost`/`127.0.0.1`. Unit tests: `src/lib/secrets-guard.test.ts`.
>
> **Residual risk (tracked as SEC-DEP-4, still open):** a hand-run `docker compose up` on a server
> also merges the override file, and without `SERVICE_FQDN_WEB` `APP_URL` falls back to
> `http://localhost:3000`, so the bypass would apply there too. Deploying only through Coolify
> (checklist item 1) avoids this; the SEC-DEP-4 fix closes it.

**Where**
- `docker-compose.yml:11` `BETTER_AUTH_SECRET=${SERVICE_BASE64_64_AUTH:-dev-only-auth-secret-change-me-0000000000000000}`
- `docker-compose.yml:12`, `:34` `ENCRYPTION_KEY=${SERVICE_BASE64_64_ENCRYPTION:-dev-only-encryption-key-change-me-00000000000000}`
- `docker-compose.yml:10`, `:33`, `:59` Postgres `houston` / `houston` fallback
- Same lines in `docker-compose.image.yml:10-12`, `:29-30`, `:43`
- Guard that exists only for RustFS: `src/instrumentation.ts:7` → `src/lib/storage.ts:72-77`
- Consumers of `ENCRYPTION_KEY`: `src/lib/crypto.ts:3-7` (all encrypted settings and columns),
  `src/server/notify/links.ts:8-16` (HMAC for unauthenticated "Mark done" links),
  `src/server/calendar/sync.ts:204-206` (Microsoft Graph `clientState`)

**What is wrong.** On Coolify the `SERVICE_*` magic variables are generated, so the fallbacks are
not used there. But the app never checks the values: if the stack is started anywhere the magic
variables are not generated (plain `docker compose up -d` on a VPS, a Coolify "Dockerfile" or raw
compose resource, a typo or a deleted variable in the Coolify UI), it starts in production with
secrets that are published in this public repository. VITA-115 refuses this for RustFS only. Better
Auth's own check only rejects its own built-in default, and the fallback is long enough to pass.

**Exploit scenario.** The owner deploys with `docker compose up -d` on a server (the README's
backup snippet already assumes shell access to the stack). An attacker who reads this repo knows
`ENCRYPTION_KEY`:
1. They mint a valid token for `POST /api/notify/action` (a public path, `src/server/auth/rules.ts:19`)
   with `{"k":"task","id":N,"a":"done","exp":…}` and an HMAC under `notify-action:<known key>`,
   and complete any task or reminder by id without a session.
2. They compute `clientState` for `POST /api/calendar/microsoft/notify` (also public) and send forged
   Graph change notifications.
3. Any leak of a DB dump or volume backup (the `.backups/` folder, a Coolify S3 backup) now
   decrypts every stored secret: OAuth refresh tokens for Google and Microsoft, IMAP/SMTP passwords,
   Proton Bridge passwords, the Anthropic and OpenAI keys, Telegram bot token. With a known
   `BETTER_AUTH_SECRET` the TOTP secrets in `two_factor` (Better Auth encrypts them with that
   secret) are also readable, so 2FA is gone too.
The Postgres `houston/houston` fallback is only reachable inside the compose network (no `ports:`),
so on its own it is not exploitable. It does mean any other container on that network can log in.

**Fix.**
- Extend `assertSafeCredentials` (or add `assertSafeSecrets`) and call it in `src/instrumentation.ts`
  **and** at worker start (`worker/index.ts`) when `NODE_ENV=production`: refuse a missing value,
  anything containing `dev-only`/`change-me`, values shorter than 32 characters, and a DB URL whose
  password is `houston`.
- Optionally drop the fallbacks from the two server compose files and use `${VAR:?message}`, so
  `docker compose` itself refuses to start without generated values (Coolify still fills them).

---

## SEC-DEP-2 — No HTTP security headers (Low)

**Where.** `next.config.ts:3-17` has no `headers()`; `src/proxy.ts:9-37` sets none. Confirmed live:
`/login`, `/api/health`, `/_next/static/*` and the 404 page carry no `Content-Security-Policy`,
`Strict-Transport-Security`, `X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options`,
`Referrer-Policy` or `Permissions-Policy`. Coolify's Traefik adds none by default. (The mail and
notes attachment routes and the mail HTML iframe do set their own sandbox CSP, which is good.)

**Exploit scenario.** A stored XSS anywhere in the app (mail HTML, notes, news content, AI output;
that is the injection session's area) runs with no CSP to stop script loading or exfiltration.
Without HSTS, the first request from a hostile network (hotel Wi-Fi) can be downgraded to HTTP
before Traefik's redirect. Clickjacking is mostly blocked already: session cookies are
`SameSite=Lax`, so a cross-site iframe loads the app logged out.

**Fix.** Add `async headers()` in `next.config.ts` for `/:path*`:
`Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY` (plus `frame-ancestors 'none'`), `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`, and a CSP. Start with
`Content-Security-Policy-Report-Only` (`default-src 'self'; img-src 'self' data: blob: https:;
style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self';
frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'`) and tighten
`script-src` with nonces once it is clean. Check passkeys and the voice audio player against it.

---

## SEC-DEP-3 — `X-Powered-By: Next.js` header (Low)

**Where.** `next.config.ts:3` (no `poweredByHeader: false`). Seen live on the rendered 404 page.

**Exploit scenario.** Makes fingerprinting trivial: a scanner looking for a Next.js advisory
(for example the 2025 middleware auth-bypass class) finds the host straight away.

**Fix.** `poweredByHeader: false` in `next.config.ts`.

---

## SEC-DEP-4 — Override file publishes `web:3000` on the host (Low)

**Where.** `docker-compose.override.yml:8-9` (`ports: "3000:3000"`), plus the local-only RustFS
keys at `:11-20`.

**What is wrong.** Docker Compose merges `docker-compose.override.yml` automatically into any plain
`docker compose up`. The file header says Coolify uses only `docker-compose.yml`, which matches
Coolify's behaviour (it reads the one configured compose file). If the stack is ever started by
hand on a server, though, port 3000 is published on all interfaces, bypassing the proxy and TLS,
and the RustFS keys become `houston-local` / `houston-local-only-not-for-servers`. Those pass the
VITA-115 check because they are not in `KNOWN_CREDENTIALS` (`src/lib/storage.ts:50`).

**Exploit scenario.** The owner SSHes into the Coolify host and runs `docker compose up -d` in the
repo to debug. The app is now on `http://<server-ip>:3000` (Docker's iptables rules bypass `ufw`),
and RustFS runs with keys that are public in this repo. Combined with SEC-DEP-1, every fallback
secret is in play.

**Fix.** Add `houston-local` and `houston-local-only-not-for-servers` to `KNOWN_CREDENTIALS`. Bind
the port to loopback (`"127.0.0.1:3000:3000"`), or rename the file to `docker-compose.local.yml`
and use it explicitly with `-f`.

---

## SEC-DEP-5 — Proton Bridge as root, empty passphrase fallback (Low)

**Where.** `docker-compose.yml:90-103`: no `user:`, volume mounted at `/root`,
`KEYRING_PASSPHRASE=${SERVICE_PASSWORD_PROTONBRIDGE:-}`.

**Exploit scenario.** Outside Coolify (same trigger as SEC-DEP-1) the passphrase is empty, so the
Bridge keychain on the `protonbridge` volume, which holds the Proton session and the
Bridge-generated IMAP/SMTP password, is effectively unencrypted. Anyone who gets a copy of the
volume or a backup can read the mailbox. The container also runs a third-party community image as
root, so a compromise of that image has root inside the container.

**Fix.** Use `${SERVICE_PASSWORD_PROTONBRIDGE:?}` so it can't be empty. Pin the image by digest
(see SEC-DEP-6). Check whether the image supports a non-root user; if it does, set `user:` and move
the volume.

---

## SEC-DEP-6 — Mutable image and action references (Low)

**Where.**
- `docker-compose.image.yml:5`, `:26` `ghcr.io/…/houston:${HOUSTON_VERSION:-latest}`;
  `.github/workflows/release.yml:31` always pushes `latest`.
- `Dockerfile:2`, `:18` `node:22-alpine` (floating tag); `docker-compose.yml:56`, `:69`, `:91`
  (tags, no digests; RustFS is a pre-release `1.0.0-alpha.69`).
- `.github/workflows/ci.yml:25-27`, `release.yml:14-32`: third-party actions by major tag (`@v3`…`@v6`),
  not by commit SHA. `release.yml` has `packages: write`.

**Exploit scenario.** A compromised upstream tag (the tj-actions/changed-files case in March 2025)
runs in the release job with a `GITHUB_TOKEN` that can push to GHCR. It pushes a backdoored
`houston:latest`, and the next Coolify redeploy with the default `HOUSTON_VERSION` runs it with all
the secrets. Dependabot is set up for actions, docker and npm (`.github/dependabot.yml`), which
keeps SHA pins current.

**Fix.** Pin actions to full commit SHAs (keep the tag as a comment). In Coolify, set
`HOUSTON_VERSION` to an exact version, or default the compose file to a version and not `latest`.
Pin base and service images by `@sha256:` digest (Dependabot updates digests too).

---

## SEC-DEP-7 — Backup and local-compose ignores live only in `.git/info/exclude` (Low)

**Where.** `.gitignore` covers `.env*` (`:34`, with `!.env.example`) but not `.backups/` or
`compose.*.local.yml`. Those are ignored only in the main checkout's `.git/info/exclude`, which is
not versioned.

**Exploit scenario.** On a fresh clone (new laptop, CI, another contributor), `git add -A` after a
backup run picks up `.backups/*.sql` (all data plus the encrypted secrets; with SEC-DEP-1 they can
be decrypted) or a `compose.prodtest.local.yml` with real values. The repo is public, so one push
publishes them.

**Fix.** Add `.backups/` and `compose.*.local.yml` to `.gitignore`. `.dockerignore` already
excludes `.env*`; add `.backups` and `compose.*.local.yml` there too, so they never land in the
build context or a pushed image layer.

---

## SEC-DEP-8 — `docker-compose.image.yml` drifted from `docker-compose.yml` (Info)

**Where.** `docker-compose.image.yml:52-59` vs `docker-compose.yml:68-81`. The image variant has no
`RUSTFS_CONSOLE_ENABLE=false`, no RustFS health check (and no `depends_on: rustfs`), no
`PROTON_BRIDGE_HOST` or proton service, and no worker health check. Not exploitable from outside
(no ports are published), but the RustFS web console listens inside the stack network.

**Fix.** Keep the two files in sync (or generate one from the other). At least add
`RUSTFS_CONSOLE_ENABLE=false`.

---

## SEC-DEP-9 — Dependency audit (Info)

`pnpm audit --prod` reports **one moderate advisory and no high or critical ones**:
- GHSA-67mh-4wv8-2f99, `esbuild <=0.24.2`, via `better-auth > drizzle-kit > @esbuild-kit/esm-loader`.
  It only affects esbuild's dev server. It is not traced into `.next/standalone` and nothing runs it
  in production. Fix: none needed. It goes away when better-auth drops or updates the drizzle-kit
  dependency (Dependabot).

Auth and crypto libraries are current: `better-auth ^1.7.30`, `@better-auth/passkey 1.7.30`,
`next 16.5.1`, `nodemailer ^10.6.4`, `imapflow ^2.12.2`. Crypto is Node's built-in AES-256-GCM with
random IVs (`src/lib/crypto.ts`). Install scripts: `package.json` has no `postinstall`/`prepare`, and
pnpm only allows `esbuild` to run build scripts (`pnpm-workspace.yaml`, `allowBuilds`); `sharp` and
`unrs-resolver` are blocked.

---

## Checked and OK

- **Container user**: `web` and `worker` run as the unprivileged `app` user (`Dockerfile:21`, `:30`).
  Files are `--chown=app:app`. Multi-stage build: no dev deps, no source, no `.git` in the runtime image.
- **Ports**: `docker-compose.yml` publishes nothing. Postgres, RustFS and Proton Bridge (`expose:` only)
  are reachable only on the compose network; Coolify's proxy routes the domain to `web:3000`
  (`SERVICE_FQDN_WEB_3000`). The dev compose ports (5433, 9010, greenmail) are in `docker-compose.dev.yml`, which is never deployed.
- **Volumes / health checks**: named volumes for Postgres, RustFS and Bridge. Health checks on web
  (`/api/health`, returns only `{ok}`), worker (heartbeat file), Postgres and RustFS.
- **RustFS defaults**: refused in production (VITA-115), except the override keys (SEC-DEP-4). Console disabled in `docker-compose.yml`.
- **Source maps**: none in `.next/static` after a production build (`productionBrowserSourceMaps` is off).
- **Error leakage**: production 500s return a plain `Internal Server Error` and stack traces go only
  to the server log. The two API routes that echo `e.message` (`src/app/api/reading/books/route.ts:33`,
  `src/app/api/overview/layout/route.ts:32`) are owner-only.
- **Logging**: no secrets, tokens or mail bodies are logged. Telegram errors redact the bot token
  (`src/server/notify/senders.ts`, tested). Errors are logged as messages or objects without request
  bodies. `cli reset-owner` and the MCP token rotation command print a password or token on purpose, to the
  operator's terminal. The seed prints the bootstrap hint `admin / admin` (see the checklist).
- **Build secrets**: the build stage sets only a dummy `DATABASE_URL`. `.dockerignore` excludes `.env*`, `.git`, `.claude`.
- **CI / release**: no secrets beyond `GITHUB_TOKEN`; the CI test values are throwaway. `release.yml`
  runs only on tag pushes, with least-privilege `permissions` (`contents: read`, `packages: write`).
  No `pull_request_target`.
- **Git history** (153 commits, all refs): no Anthropic, OpenAI, AWS, GitHub, Slack, Google or
  Telegram tokens, no private keys, no OAuth client secrets, and no `.env` file ever committed
  (only `.env.example`).
- **`.env.example` / `scripts/setup-env.mjs`**: placeholder secrets; `setup-env` writes random
  48-byte secrets and never overwrites an existing `.env`. `DEV_AUTH_BYPASS` is ignored when
  `NODE_ENV=production` (`src/server/auth/rules.ts:90`), and the Dockerfile sets `NODE_ENV=production`.

## Overlap with the other audit sessions (not assessed here)

- Auth: the bootstrap `admin`/`admin` setup window opens on every container start until setup is
  done. On a public domain, whoever finishes `/setup` first becomes the owner (auth session).
- Auth: Better Auth rate limiting keys on the client IP. Behind Traefik, confirm that a spoofed
  `X-Forwarded-For` can't rotate the key (auth session).
- XSS: the missing CSP (SEC-DEP-2) matters most for the mail and notes HTML rendering (injection session).

## Pre-deploy checklist (Coolify)

1. Deploy as **Docker Compose** from the repo with *Docker Compose Location* `/docker-compose.yml`
   (or `/docker-compose.image.yml`). Never start the stack by hand with `docker compose up` on the
   server (SEC-DEP-1, SEC-DEP-4).
2. After the first deploy, open the service's **Environment Variables** and check that Coolify
   generated non-empty values for `SERVICE_BASE64_64_AUTH`, `SERVICE_BASE64_64_ENCRYPTION`,
   `SERVICE_USER_POSTGRES`, `SERVICE_PASSWORD_POSTGRES`, `SERVICE_USER_RUSTFS`,
   `SERVICE_PASSWORD_RUSTFS` and, if you use the proton profile, `SERVICE_PASSWORD_PROTONBRIDGE`.
   Never edit or delete them later: changing the encryption key makes stored secrets unreadable.
3. Make sure `SERVICE_FQDN_WEB` is the final **https://** domain before the first start (it is
   `APP_URL`, the Better Auth origin and the passkey RP ID), and that Coolify issued the TLS
   certificate and redirects HTTP to HTTPS.
4. Do **not** set `DEV_AUTH_BYPASS` or override `NODE_ENV` in Coolify.
5. When using the prebuilt image, set `HOUSTON_VERSION` to an exact version, not `latest` (SEC-DEP-6).
6. Finish `/setup` right after the first deploy, inside the 30-minute window, so nobody else can
   claim the owner account.
7. Until SEC-DEP-2/3 are fixed in code, you can add HSTS, `X-Content-Type-Options`,
   `X-Frame-Options` and `Referrer-Policy` in Coolify (Traefik labels / custom headers middleware).
8. Turn on Coolify's Postgres backup and include the `rustfsdata` volume. Keep backups out of the
   repo folder, or in `.backups/` only once SEC-DEP-7 is fixed. Keep the backup destination as
   private as the server: the backups contain the encrypted secrets.
9. Make sure no host firewall rule or Coolify "Ports Mappings" setting publishes 5432, 9000 or 9001.
