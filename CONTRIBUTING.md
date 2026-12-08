# Contributing

Thanks for helping. Command Center is a single-owner, self-hosted dashboard; changes should keep it calm, private and easy to deploy.

## Setup

```bash
pnpm install
pnpm services                 # Postgres :5433, RustFS :9010 (Docker)
pnpm setup:env                # .env with random secrets
pnpm db:migrate && pnpm db:seed --sample
pnpm dev                      # http://localhost:3000
pnpm worker                   # background jobs, second terminal
```

`DEV_AUTH_BYPASS=true` in `.env` skips login locally (never in production). Set it to `false` to work on auth or the setup wizard; the seed prints the bootstrap login (`admin` / `admin`, open for 30 minutes). For email, any SMTP catcher works, for example [Mailpit](https://mailpit.axllent.org) with Custom SMTP `localhost:1025`.

## Before you open a pull request

- `pnpm lint && pnpm typecheck && pnpm test && pnpm build` pass
- UI changes are checked in a browser at desktop and phone width
- Follow the layout rules in `CLAUDE.md` (app shell, cards, scroll areas; no gradients, no emoji)
- Keep each module in its own files (see the module table in `CLAUDE.md`)
- Don't commit generated migrations from feature branches unless asked; schema changes go in `src/db/schema/<module>.ts`
- Never commit secrets or personal data. Secrets belong in the encrypted settings store (`setSetting`)

## Commit style

Short imperative subject with a scope, e.g. `feat(reading): reading goals`, `fix(auth): …`. Describe *why* in the body when it isn't obvious.

## Releases

Maintainers tag `vX.Y.Z`; CI then publishes a multi-arch image to GHCR. Update `CHANGELOG.md` in the same pull request as the change.
