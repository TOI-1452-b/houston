# Command Center (houston) — working rules

Personal dashboard. Next.js 16 (App Router, see AGENTS.md: read `node_modules/next/dist/docs/` before using an API you're unsure of), Drizzle + Postgres, worker process, MCP server. `cacheComponents` is OFF; pages are dynamic.

## Specs
- Tickets: `docs/tickets/INDEX.md` and `docs/tickets/VITA-*.md` (exported from Linear project P-VITA-3). They are the spec; acceptance criteria must be met.
- Design: `docs/design/project/*.dc.html` (one file per screen, open in a browser to read the markup). Colors/type/shapes are in `src/app/globals.css` tokens.
- **VITA-118 layout rules apply to every page**: use `Shell` (fixed header, only `#content` scrolls), `Page`, `CardRow`, `ScrollArea` (lists scroll inside cards with the max heights in VITA-118), `SideNav`. No gradients, no emoji.

## Module boundaries (so parallel work doesn't collide)
Each module owns ONLY these files. Do not edit another module's files.
| What | Where |
| -- | -- |
| Tables | `src/db/schema/<module>.ts` |
| Service layer (UI + MCP both call it) | `src/server/<module>/` |
| Pages | `src/app/(app)/<module>/` |
| Overview widget | `src/widgets/<module>.tsx` (receives `size`; each size shows different content) |
| MCP tools | `src/mcp/tools/<module>.ts` (`ToolDef[]`; set `destructive: true` for deletes → guardrails require `confirm: true`; return `link` for deep links) |
| ⌘K search | `src/lib/search/<module>.ts` |
| Worker jobs | `worker/jobs/<module>.ts` (only run while the module is active) |
| Seed | `src/db/seeds/<module>.ts`, registered with one line in `src/db/seeds/index.ts` |
| Settings section | `src/app/(app)/settings/sections/<section>.tsx` (owner in the file header) |
| ⌘K actions | one line each in `src/lib/palette-actions.ts` |
| Components | shared ones in `src/components/ui/` (add, don't change existing APIs); module-only ones in `src/components/<module>/` |

Shared files (`src/server/dashboard.ts`, `src/mcp/server.ts`, `src/components/shell/*`, `src/lib/modules.ts`, registries): change only if your ticket requires it, keep changes minimal and additive.

## Database & migrations
- Local DB per worktree: `DB_NAME=houston_<module> pnpm setup:env` then `pnpm db:migrate && pnpm db:seed --sample`.
  `setup:env` also sets `S3_BUCKET=houston-<module>`. Worktrees must never share a bucket: book files live at `books/{id}/` and ids start at 1 in every DB. Older `.env` files still say `S3_BUCKET=houston`; change that line.
- Iterate with `pnpm db:push`. **Do not commit files in `drizzle/`** from module branches — migrations are regenerated once at integration (`pnpm db:generate`).
- Secrets (API keys, passwords, tokens) are stored via `setSetting` (encrypted) or encrypted columns (`encrypt()` from `src/lib/crypto.ts`) and are never returned by MCP tools.

## Commands
`pnpm services` (Postgres :5433, RustFS :9010) · `pnpm dev` · `pnpm worker` · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm build`.
Before finishing: lint, typecheck, test and build must pass, and the pages must be checked in a browser.

## Auth
Until the auth milestone lands, local dev runs without login. After it lands, `DEV_AUTH_BYPASS=true` in `.env` skips login in dev only (never in production).
