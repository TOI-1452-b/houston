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

## Claude Desktop

Settings › Claude & MCP shows the endpoint and lets you rotate the token. Config:

```json
"command-center": { "url": "https://<your-domain>/mcp", "headers": { "Authorization": "Bearer <token>" } }
```

## License

MIT
