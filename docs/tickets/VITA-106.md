# VITA-106 · Deploy on Coolify: web, worker, Postgres, backups, domain

Milestone: 7 · Deploy on Coolify
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA. Needs access to Coolify (`cool.quantifin.org`) and Cloudflare DNS, so `needs-human`.

## Acceptance criteria

- [ ] Coolify resource from the public GitHub repo's Docker Compose: `web`, `worker`, `postgres`, `rustfs` (exactly the flow from VITA-114)
- [ ] Persistent volumes for Postgres data and `rustfs-data` (PDFs)
- [ ] Domain (e.g. `dash.<domain>`) via Cloudflare, HTTPS through the Coolify proxy
- [ ] No env vars typed into Coolify: all secrets come from Coolify magic variables; mail, Anthropic key and time zone are set in the setup wizard
- [ ] Daily Postgres backup (Coolify scheduled backup or S3) plus a backup of the `rustfs-data` volume; restore tested once
- [ ] Auto deploy on push to `main`; health check on `/api/health`
- [ ] Claude Desktop connected to the production `/mcp`
