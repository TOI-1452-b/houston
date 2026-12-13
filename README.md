# Command Center

A calm, private dashboard: projects & tasks, an AI-ranked news feed, PDF reading with goals, calendar, mail, notes and reminders, all reachable from Claude Desktop through an MCP server. Self-hosted, one owner, zero manual env vars on Coolify.

![Overview with sample data](docs/screenshot.jpg)

## Deploy on Coolify

1. Coolify → **New resource** → **Public repository** → paste this repository's URL → build pack **Docker Compose** → **Deploy**.
2. Open the domain Coolify assigns. The app sends you to `/setup`.
3. Sign in with **`admin` / `admin`**. This login only opens `/setup` and only works for **30 minutes** after the container starts (restart the `web` container for a new window). The container log shows `Setup open until hh:mm`.
4. Follow the wizard: your account → email delivery (Resend, Gmail or any SMTP server; a test email must arrive) → verify your email (link or 6-digit code) → time zone and language → optional Anthropic API key → done. The `admin` account is deleted, sign-up closes for good and your MCP token is shown once.

No `.env`, no keys in the Coolify UI. All infrastructure secrets come from Coolify magic variables that are generated on the first deploy and kept across redeploys:

| Variable | Used for |
| -- | -- |
| `SERVICE_FQDN_WEB_3000` | Public URL, Better Auth base URL and trusted origin |
| `SERVICE_USER_POSTGRES`, `SERVICE_PASSWORD_POSTGRES` | Database |
| `SERVICE_USER_RUSTFS`, `SERVICE_PASSWORD_RUSTFS` | Object storage (PDFs) |
| `SERVICE_BASE64_64_AUTH` | `BETTER_AUTH_SECRET` |
| `SERVICE_BASE64_64_ENCRYPTION` | `ENCRYPTION_KEY`, encrypts secrets stored in Postgres (SMTP password, API keys) |

Everything else (mail, Anthropic key, time zone, name) lives in the app's settings, encrypted where secret.

**Prebuilt image:** tagged releases are published as a multi-arch image (`linux/amd64`, `linux/arm64`) to `ghcr.io/toi-1452-b/houston`. To deploy the image instead of building, point Coolify's *Docker Compose Location* to `/docker-compose.image.yml` (optionally pin `HOUSTON_VERSION`).

### Upgrades and backups

Redeploy (or pull a newer image). Migrations run automatically on start, then the idempotent seed. **Back up the Postgres volume before upgrading**, e.g. in Coolify via *Backups* on the postgres service, or:

```bash
docker compose exec postgres pg_dump -U "$SERVICE_USER_POSTGRES" houston > houston-$(date +%F).sql
```

PDFs, covers, extracted page text and summaries live in RustFS (volume `rustfsdata`), not in Postgres. Back it up together with the database (in Coolify: add the volume to *Backups*), or by hand:

```bash
docker run --rm --volumes-from "$(docker compose ps -q rustfs)" -v "$PWD":/backup alpine tar czf /backup/rustfs-$(date +%F).tgz -C /data .
```

Restore: stop the stack, then unpack into the volume and start again (restore the matching Postgres dump too, since book rows point at these files):

```bash
docker compose stop web worker rustfs
docker run --rm --volumes-from "$(docker compose ps -aq rustfs)" -v "$PWD":/backup alpine sh -c "rm -rf /data/* && tar xzf /backup/rustfs-2026-01-01.tgz -C /data"
docker compose start rustfs web worker
```

RustFS has no published port and its console is off; only `web` and `worker` reach it at `http://rustfs:9000`. The app refuses to start with well-known credentials (`rustfsadmin`, the dev fallbacks) and creates the bucket on boot.

**Other S3 storage (optional):** storage is plain S3, so you can use AWS S3, Cloudflare R2 or MinIO instead by overriding four variables on `web` and `worker`: `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` (plus `S3_REGION` if not `us-east-1`; path-style addressing is used). The `rustfs` service can then be removed.

### Lost password

- With email access: *Forgot password?* on the login page sends a reset link (valid 1 hour, works once).
- Without email access: open the `web` container's terminal in Coolify and run

```bash
cli reset-owner
```

It prints a new password, signs out every session, turns off two-factor, removes all passkeys and revokes the MCP token (create a new one with `cli mcp-token`). `cli reset-owner --email new@example.com --password '…'` also changes the email or sets a password you choose.

## Local development

```bash
pnpm install
pnpm services          # Postgres on :5433, RustFS on :9010 (Docker)
pnpm setup:env         # writes .env with random secrets
pnpm db:migrate && pnpm db:seed --sample
pnpm dev               # http://localhost:3000   (and `pnpm worker` in a second terminal)
```

Or run the whole stack in Docker: `docker compose up` (web on http://localhost:3000, worker, Postgres, RustFS).

`DEV_AUTH_BYPASS=true` (default in `.env.example`) skips the login in development; it is ignored when `NODE_ENV=production`. Set it to `false` to work on login and setup. For email, a local SMTP catcher like Mailpit (`localhost:1025`, Custom SMTP) is enough. Contribution guide: [CONTRIBUTING.md](CONTRIBUTING.md).

## Architecture

- `src/app` – Next.js App Router. L1 overview (`/`), L2 sections, L3 details. `/login`, `/setup`, password reset in `src/app/(auth)`.
- `src/proxy.ts` – auth gate in front of every page and `/api/*`; `/mcp` and `/api/health` are outside session auth.
- `src/server` – service layer shared by UI and MCP (`src/server/auth` = Better Auth, setup state, mail).
- `src/widgets` – overview widgets; a module is active only while its widget is on the dashboard.
- `src/mcp` – MCP server, guardrails, tools per module. Secrets are never returned.
- `worker/` – scheduled jobs (feeds, scoring, sync), same image, separate process.
- `src/db` – Drizzle schema, one file per module; migrations in `drizzle/`.
- `scripts/cli.ts` – admin CLI (`reset-owner`, `mcp-token`), available as `cli` in the container.

## Calendars

The Calendar page (**+ Connect calendar**) brings Google, Microsoft, iCloud and Proton into one view. Every connect dialog has the same steps behind its ⓘ. Credentials are stored encrypted and never returned by MCP. The worker (`pnpm worker`) syncs: Google every 2 min, Microsoft live via webhooks (polling every 2 min as fallback), iCloud every 5 min, Proton every 15 min.

**Google and Microsoft** (two-way; Microsoft live via webhooks): register your own Google and Microsoft app once per install in *Settings › Connections*, then connect each account with **Continue with Google** / **Continue with Microsoft**. One sign-in covers calendar and mail. The only redirect URIs are `https://<your-domain>/api/connect/google/callback` and `https://<your-domain>/api/connect/microsoft/callback` (locally `http://localhost:3000/...`). Step-by-step setup: [docs/connections.md](docs/connections.md). Microsoft live updates need an `https://` `APP_URL`, and `/api/calendar/microsoft/notify` must stay reachable without a login.

**iCloud** (CalDAV, two-way): [account.apple.com](https://account.apple.com) › *Sign-In and Security › App-Specific Passwords* → generate one and paste it with your Apple ID email. Never use your normal Apple password.

**Proton** (read-only, paid plan): Proton Calendar › *Settings › Calendars › Share with anyone › Create link* → **Full view** → copy and paste the link. Anyone with the link can read the calendar; revoke it in Proton at any time.

## Notifications & reminders

Settings › Notifications picks one channel, **email**, **WhatsApp** or **Telegram**, for each of three things, or turns it off:

- **Reminders**: the default for new reminders (each reminder can choose its own) and reminders set on tasks and milestones.
- **Urgent news**: when it is sent (each item at 90+, a daily list, or never) is set in Settings › News.
- **Morning digest**: a one-line nudge at the time you pick ("Today: 3 events, 2 tasks, 1 overdue · First up: 09:30 Standup"). Nothing is sent on days with nothing on.

Only channels that are set up can be picked. Everything is free. The worker (`pnpm worker`) sends: reminder alerts while the Reminders widget is on the dashboard, the digest, task reminders and urgent news while Reminders, Projects or News is on.

**WhatsApp via CallMeBot** (free, personal use; messages pass through CallMeBot):

1. Add the CallMeBot WhatsApp number to your contacts (the current number is in the [CallMeBot guide](https://www.callmebot.com/blog/free-api-whatsapp-messages/)).
2. Send it the message "I allow callmebot to send me messages".
3. Paste the API key from its reply into Settings › Notifications, together with your number in international format, and press **Send test**.

**Telegram** (free, official Bot API, with Done · Snooze · Tomorrow buttons): message @BotFather, send `/newbot`, paste the token in Settings › Notifications, press **Link chat** and send the shown `/start CODE` to your bot. With an `https://` `APP_URL` the app registers a webhook (`/api/telegram/webhook/{secret}`); otherwise the worker long-polls. Both `/api/telegram/*` and `/api/notify/action` (signed mark-done links from mails) must stay reachable without a login.

Email uses the SMTP settings (`smtp.host`, `smtp.port`, `smtp.secure`, `smtp.user`, `smtp.password`, `smtp.from`) and sends to `notify.email`, else the account email.

## Claude Desktop (MCP)

The MCP server lives at `https://<your-domain>/mcp` (Streamable HTTP, `Authorization: Bearer <token>`). Settings › Claude and MCP (⌘, or `?settings=mcp`) shows the endpoint, rotates the token (the old one stops at once; the new one is shown once) and copies a ready config. On the server you can also print a fresh token with `node dist/cli.mjs mcp-token` (`pnpm cli mcp-token` locally).

Claude Desktop (`Settings › Developer › Edit config` → `claude_desktop_config.json`, then restart; needs Node.js for `npx`):

```json
{
  "mcpServers": {
    "command-center": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your-domain>/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

Claude Code:

```bash
claude mcp add --transport http command-center https://<your-domain>/mcp --header "Authorization: Bearer <token>"
```

Guardrails (`src/mcp/guardrails.ts`): secrets (API keys, SMTP/Resend, MCP token, auth/encryption secrets, DB/RustFS credentials) are never returned, set or logged; deletes need `confirm: true` and otherwise return a preview; IDs or unique names are accepted; 60 calls per minute; every call is logged in `mcp_calls`.

## Security

See [SECURITY.md](SECURITY.md) for how to report a vulnerability. The auth audit is in [docs/security/auth.md](docs/security/auth.md).

**Reverse proxy.** Keep `web` behind Coolify's proxy and never publish port 3000 directly. The login rate limit (10 tries per 15 minutes per IP) reads the client IP from `X-Forwarded-For`, which Traefik sets; a client talking to port 3000 directly could choose its own. Behind Cloudflare set `AUTH_IP_HEADER=cf-connecting-ip`; behind a proxy chain that appends to `X-Forwarded-For`, list its addresses in `AUTH_TRUSTED_PROXIES` (CIDRs).

## License

[MIT](LICENSE)
