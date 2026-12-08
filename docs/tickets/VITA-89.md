# VITA-89 · Set up repo: Next.js app, worker, Postgres, Docker Compose

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center` (new). Private project, not VITA.

## Goal

One repo that runs the whole Command Center locally with one command and builds the images Coolify will deploy.

## Scope

* Next.js (App Router, TypeScript, strict), pnpm
* ORM with migrations (Drizzle preferred, Prisma fine)
* `worker/` entry point in the same repo for scheduled jobs (feeds, scoring). Same codebase, separate process.
* `Dockerfile` (multi-stage, standalone output) and `docker-compose.yml` with `web`, `worker`, `postgres`, `rustfs` (see VITA-114 and VITA-115)
* No manual env vars in production: secrets come from Coolify magic variables (VITA-114). For local dev `pnpm setup:env` writes a `.env` with random values; `.env.example` documents them
* Lint, format, typecheck, a minimal test runner, CI on push

## Acceptance criteria

- [ ] `docker compose up` starts web, worker and Postgres; the app answers on `localhost:3000`
- [ ] Migrations run on start of `web`
- [ ] Worker logs a heartbeat every minute
- [ ] CI runs lint, typecheck and tests on every push
- [ ] README explains local setup in under 10 lines
