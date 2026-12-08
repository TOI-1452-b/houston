# Command Center

A calm, private dashboard: projects & tasks, an AI-ranked news feed, PDF reading with goals, calendar, mail, notes and reminders, all reachable from Claude Desktop through an MCP server. Self-hosted on Coolify with zero manual env vars.

## Local development

```bash
pnpm install
pnpm services          # Postgres on :5433, RustFS on :9010 (Docker)
pnpm setup:env         # writes .env with random secrets
pnpm db:migrate && pnpm db:seed --sample
pnpm dev               # http://localhost:3000   (and `pnpm worker` in a second terminal)
```

## Deploy on Coolify

New resource → Public repository → this repo → build pack **Docker Compose** → Deploy. Open the assigned domain; the app walks you through setup. Secrets come from Coolify magic variables (`SERVICE_*`). Back up the Postgres volume before upgrading; migrations run on boot.

## Architecture

- `src/app` – Next.js App Router. L1 overview (`/`), L2 sections, L3 details. `/mcp` is the MCP endpoint (bearer token).
- `src/server` – service layer shared by UI and MCP.
- `src/widgets` – overview widgets; a module is active only while its widget is on the dashboard.
- `src/mcp` – MCP server, guardrails, tools per module.
- `worker/` – scheduled jobs (feeds, scoring, sync), same codebase, separate process.
- `src/db` – Drizzle schema, one file per module; migrations in `drizzle/`.

## Notifications & reminders

Settings › Notifications chooses per notification type (morning digest, due soon, overdue, project at risk, task added by Claude, urgent news, reminders) whether it goes by **email**, **WhatsApp**, **Telegram** or nowhere. Everything is free. The worker (`pnpm worker`) sends; removing the Reminders widget from the dashboard stops all sends.

**WhatsApp via CallMeBot** (free, personal use; messages pass through CallMeBot):

1. Add the CallMeBot WhatsApp number to your contacts (the current number is in the [CallMeBot guide](https://www.callmebot.com/blog/free-api-whatsapp-messages/)).
2. Send it the message "I allow callmebot to send me messages".
3. Paste the API key from its reply into Settings › Notifications, together with your number in international format, and press **Send test**.

**Telegram** (free, official Bot API, with Done · Snooze · Tomorrow buttons): message @BotFather, send `/newbot`, paste the token in Settings › Notifications, press **Link chat** and send the shown `/start CODE` to your bot. With an `https://` `APP_URL` the app registers a webhook (`/api/telegram/webhook/{secret}`); otherwise the worker long-polls. Both `/api/telegram/*` and `/api/notify/action` (signed mark-done links from mails) must stay reachable without a login.

Email uses the SMTP settings (`smtp.host`, `smtp.port`, `smtp.secure`, `smtp.user`, `smtp.password`, `smtp.from`) and sends to `notify.email`, else the account email.

## Claude Desktop

Settings › Claude & MCP shows the endpoint and lets you rotate the token. Config:

```json
"command-center": { "url": "https://<your-domain>/mcp", "headers": { "Authorization": "Bearer <token>" } }
```

## License

MIT
