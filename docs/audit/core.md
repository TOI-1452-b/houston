# Audit · core tickets (branch `claude/audit-core-46f570`)

Checked against `docs/tickets/VITA-*.md` on 2026-12-08. Legend: **✔** met before the audit · **fixed** implemented in this branch · **needs-human** needs a real account / server / decision · **other module** gap lives in a file another session owns (listed at the end).

## VITA-89 · Repo setup
- ✔ Next.js App Router, strict TS, pnpm, Drizzle, `worker/`, multi-stage Dockerfile, compose with web/worker/postgres/rustfs, `setup:env`, `.env.example`
- fixed `docker compose up` answers on `localhost:3000`: `docker-compose.override.yml` maps the port locally (Coolify only reads `docker-compose.yml`)
- ✔ Migrations run on start of `web` (`scripts/start-web.mjs`)
- ✔ Worker heartbeat every minute
- fixed CI typecheck on a fresh checkout: `typecheck` now runs `next typegen` first (`PageProps`/`RouteContext` globals were missing)
- ✔ CI runs lint, typecheck, tests (and build) on every push
- ✔ README local setup under 10 lines (now also mentions `docker compose up`)

## VITA-90 · Data model
- ✔ All tables/fields exist (`tasks.source`, `books.cover_source` are text, not enums)
- fixed Foreign keys: `tasks.linked_item_id → items`, `tasks.linked_book_id → books`, `items.saved_book_id → books` (all `set null`). Mail/calendar links stay plain ids (other modules' tables); `activity.task_id/milestone_id` stay plain on purpose (log outlives deletes and undo)
- fixed Indexes on dates and status: `projects.status`, `tasks.start_date/completed_at/milestone_id`, `milestones.completed_at/project_id`, `item_scores.tier/dismissed_at`, `items.category`, `activity.task_id`
- ✔ Seed with `--sample`: 5 projects, ~27 tasks, 6 sources, 1 pinned book
- ✔ One pinned book (partial unique index + transaction)

## VITA-91 · Tokens & components
- ✔ Tokens, fonts via next/font, Tile, KpiCard, Card, Chip, PillButton, Segmented, ProgressBar, ProgressRing, SmoothLineChart, MiniBars, Heatmap, ScoreBadge, SideNav, CardRow, ScrollArea
- fixed `Breadcrumb` is a standalone component (`src/components/ui/breadcrumb.tsx`), used by the shell; `AppShell` exported as alias of `Shell`
- fixed `/dev/components` now also shows Breadcrumb, IconButton, ProgressRing variants, Tile states and SideNav
- fixed Contrast: `--color-faint` was 3.49:1 on cards → `#8a8882` (≥ 4.5:1 on card, inner and chip)
- ✔ No gradients/emoji in the UI (the voice ring's conic gradient is asked for by the voice ticket)

## VITA-92 · App shell
- fixed Header mark: initials from Settings › Profile name (fallback "CC") instead of hard-coded "LT" (open-source hygiene, VITA-114)
- ✔ Search field with ⌘K, mic, MCP chip (24 h), gear button
- fixed Gear hover turn 500 ms → 200 ms ease-out (VITA-118 timing)
- ✔ L2/L3 breadcrumb, ⌘K groups/highlight/↑↓/↵/⌘↵/Esc, "settings" finds page + sections
- fixed "Keyboard shortcuts" is now in ⌘K (opens the `?` overview)
- ✔ ⌘K, ⌘, and `?` shortcuts; back/forward keep the drill-down path (real routes)
- ✔ Header never scrolls (100dvh shell, `#content` scrolls); phone width wraps/stacks

## VITA-93 · Authentication
- ✔ Better Auth + Drizzle, 12–128 chars, verification required, reset 1 h, 30-day sessions, cookie flags, rate limit, username/TOTP/passkey plugins
- ✔ Login page; no second account by any route (403 hook + DB hook); unverified owner blocked; pages and `/api/*` need a session; `/mcp` needs the hashed token
- ✔ Reset link works once (code) · needs-human: real delivery through a real SMTP account
- needs-human "Logout in the header menu": VITA-113 replaced the profile menu with the gear button, so Sign out / Sign out everywhere live in Settings › Security only. Decide which ticket wins.

## VITA-113 · Settings
- ✔ ⌘K finds Settings and every section (↵, ⌘↵ new tab); gear button (mouse, Tab+Enter, touch); ⌘, / Ctrl+, from every page; deep links incl. `#keys`
- ✔ Section nav sticky, pill row on phone · fixed last section (Security) is now highlighted when scrolled to the bottom; smooth scroll respects reduced motion
- ✔ "Unsaved changes" + Save pill, leave prompt on links and tab close · fixed browser back/forward now also asks first
- other module Notifications, Voice and Storage keep their own Save buttons (not wired to the page pill)
- ✔ Profile, Email & keys (Resend/Gmail/Custom, test, masked to last 4, Anthropic test), Notifications (ⓘ popover), Voice, Claude & MCP (endpoint, rotate, copy config, chip), Security (password, TOTP, passkey, sessions with device/last seen, sign out / everywhere in accent)
- other module Storage: no rounded usage bar, no books vs papers split (shows KPI tiles)
- ✔ 8 sections instead of 7: "Modules & data" is required by VITA-132 ("Delete module data lives in Settings")
- ✔ Secrets AES-GCM, write-only; no Coolify env vars on the page
- fixed One activity entry per save also for notification prefs, WhatsApp/CallMeBot, notification email, Telegram token and single-session revoke · other module max upload size (Reading) and MCP token rotate (Assistant) still don't log
- ✔ Non-secret fields via MCP (profile, notifications, voice) · other module storage max upload has no MCP tool

## VITA-114 · Open-source setup
- ✔ Dockerfile (standalone, non-root, healthcheck), compose with pinned postgres/rustfs, SERVICE_* magic variables, migrations + idempotent seed on boot, default layout seeded
- ✔ Bootstrap `admin`/`admin`, 30-min window reopened on restart, banner, only `/setup` (pages redirect there, APIs 403) · fixed bootstrap can no longer call account-changing Better Auth endpoints (`change-password`, `two-factor`, `passkey`, `revoke-*` …) → 403
- ✔ Wizard steps 1–6 (strength meter, SMTP presets + test, link + 6-digit code, resend after 60 s, basics with browser time zone, optional AI, done: admin deleted, sessions revoked, token shown once)
- ✔ Owner can't finish without verified email; `/setup` 404 after setup; `pnpm cli reset-owner`; README backup-before-upgrade
- needs-human Fresh deploy on a clean Coolify instance with zero env vars; redeploy keeps data and secrets; GHCR multi-arch workflow run
- fixed README screenshot (`docs/screenshot.jpg`)
- ✔ LICENSE, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, CHANGELOG, issue/PR templates, CI, release workflow, Dependabot
- fixed No personal defaults: "Lenny" removed from MCP server instructions and `get_overview` description; seed rule/source names now generic ticket names. needs-human the GHCR image owner in `docker-compose.image.yml`/README is the maintainer's account (correct for the public repo, change if forked)

## VITA-118 · Layout & behavior rules
- ✔ 100dvh shell, header fixed, sticky side menus with IntersectionObserver, feed tabs outside the list, phone pill row
- fixed Back/forward restore the `#content` scroll position (`ContentScrollRestorer` in the shell; new navigations start at the top, hashes scroll to their section)
- ✔ CardRow stretch, 16/24 px gaps, stacked column fills (Assistant)
- ✔ ScrollArea (thin scrollbar, fades, focusable, overscroll contained) with the listed heights for feed, due today, rules, sources, library, top 3
- fixed News "Today by source" in a ScrollArea (300 px); project Activity uses ScrollArea (220 px per VITA-99) with **Load more**
- other module Reminders widget clips instead of scrolling; library/highlights/sources/rules have no "Load more"
- ✔ Focus ring, hover timings, popovers (hover+click, 150 ms, Esc, flip), modals (dim, lock, trap, return)
- fixed ⌘K palette locks the real scroller (`#content`), keeps focus in the input (options are not tabbable), Esc closes from anywhere; `?` overview now locks scroll, traps and returns focus
- ✔ Skeletons, empty states, reduced motion (CSS) · fixed SideNav smooth scroll respects reduced motion
- fixed Settings uses `Page`; ✔ every page uses `Shell`; overview uses its own 12-col widget grid (rows aligned by the grid), project detail has its own scroll column next to the detail panel by design (VITA-99)

## VITA-105 · Overview
- fixed Greeting line "Tuesday · 8 December · 14:31" (the weekday separator was missing)
- fixed Headline count and News tile now use the same urgent/important definition (urgent, not dismissed, published in the last 48 h)
- ✔ `/api/overview` single query round (Server-Timing header); page refreshes every 60 s via `router.refresh()`
- ✔ Whole tiles are links, lift + lighten, focus ring; Top 3 scrolls inside (132 px)
- fixed Empty state chip "All clear" when nothing is urgent · other module Reading tile says "No pinned book. Pin one in Reading." instead of "Pin a book"
- ✔ Phone width stacks in layout order

## VITA-132 · Flexible overview
- fixed Widget contract has `minRole` and `emptyState` (optional, alongside `needs`, `switchesOn`, `heights`)
- ✔ 12-col grid, 16 px gap, 160 px rows, S/M/L/XL, aligned rows, phone one column
- ✔ Per-size content for News, Projects, Calendar (XL shows the agenda, not a mini week), Reading, Assistant, Notes, Reminders, Last 7 days · other module Mail widget is still a placeholder (Mail is being built)
- ✔ Edit mode: ⌘K, `E`, drag + arrows, size switch, remove with the ticket text, add-widget library, Done/Cancel/Reset with confirm, DB per device, 200 ms animation
- other module "Edit dashboard" button in Settings › Voice briefing (it is in Settings › Modules & data)
- ✔ Module on/off: routes, ⌘K, breadcrumbs, voice categories, MCP tools, worker jobs; not-on-dashboard page; data never deleted; default layout seeded; MCP dashboard tools with confirm
- needs-human Mail on/off end-to-end (Mail module not merged yet)

## VITA-94 · Feed ingestion
- ✔ RSS + Atom, per-source interval, dedup guid → URL → title hash with both sources linked, stored fields, backoff + last error, 30-day cleanup except task/book links, queued for scoring
- fixed Seed names "Y Combinator blog"; "BBC World" stays instead of Reuters World (Reuters has no public RSS feed any more)

## VITA-95 · Urgency scoring
- ✔ Pre-filter, batches of 20, Haiku, JSON, score × weight ≤ 100, tiers, stored fields, invalid JSON retried once then "not scored"
- fixed "Re-score last 24 h" button on the News page (the Assistant "Test on last 24 h" previews without writing)
- fixed Cost guard: the model test now counts against `SCORING_DAILY_LIMIT`; variable documented in `.env.example` and passed through compose
- fixed Default rule "M&A and regulation". The seeded base prompt stays generic (no personal job title in the open-source seed); the ticket's text is `DEFAULT_BASE_PROMPT`
- needs-human real scoring with an Anthropic key (mocked in tests)

## VITA-96 · News page
- ✔ Breadcrumb, "Updated hh:mm · next fetch in x min", KPI cards, urgent card (sorted, source · rule, Make task asks for project, Dismiss keeps score), feed tabs, summary, new tab, Today by source, Load more, empty state
- ✔ Score shown as plain accent number like the design (not a round badge)

## VITA-97 · Projects service
- ✔ CRUD, filters, timestamps, `moveTask` in one transaction, computed milestone status, checklist, progress, behind plan / at risk, Europe/Berlin due today, unit tests
- fixed `deleteProject` takes an actor and logs one activity line
- fixed Notification "Mark done" (mail link, Telegram) goes through the Projects service (positions, project status, activity as System)

## VITA-98 · Projects page
- ✔ Breadcrumb + New task modal, KPI cards, project table (whole row link, at risk first), sideways scroll
- fixed Due today undo puts the task back into its previous column and position (was always "To do")

## VITA-99 · Project detail
- ✔ Board (mouse, touch, keyboard, announcements), cards, Done/In progress timestamps, filters, undo toast, milestone timeline + panel, task panel fields, stamps, checklist, links, `TASK-xx`/`MS-x`, activity collapsed + remembered, MCP `move_task` = UI move, dates in user's time zone/format
- fixed Description is rendered markdown (click/Enter to edit; raw HTML escaped, safe links only), for tasks and milestones
- fixed Task and milestone **reminders are sent** now (they were stored only)
- ✔ Activity state is one setting (single-owner app, so "per user" = the owner)

## VITA-117 · Notifications
- ✔ Channel setup with Send test, ⓘ popover with 3 steps + docs link + note, Telegram ⓘ, matrix, quiet hours, short content, notifications table, never twice (unique key), 3 retries with backoff + mail fallback + error in Settings, HTML mail with signed 24 h Mark done + Open task, WhatsApp `*bold*` + deep link, CallMeBot 3/min, MCP get/update settings without secrets, `list_notifications`, time zone handling, keys encrypted and in the denylist, README 3 steps
- fixed Task notifications also run when only Projects is on the dashboard (VITA-132: Projects switches on notifications); before they ran only inside the Reminders job
- fixed Overdue: date-only tasks get one alert the day after; timed tasks have a 2 h look-back so a short worker outage doesn't skip them
- fixed Batching: task notifications due within the next 5 minutes join the same message (reminders keep their exact time)
- fixed Short WhatsApp/Telegram messages link to `/projects` or `/news` instead of always `/reminders`
- fixed `notify_me(text, channel?)` MCP tool (Projects tools, sends now, falls back to mail)
- ✔ Quiet hours: due soon/overdue are skipped and land in the digest; other types are held until quiet hours end (= before the next digest)
- other module ⓘ popover uses `role="tooltip"` while containing a link (works with keyboard and touch; a11y role nit)
- needs-human real WhatsApp delivery through CallMeBot and real SMTP (mocked senders in `notify.test.ts`)

## Left for other module owners
- **Mail:** widget per-size content and "Connect your first mailbox" empty state; `needs: "a connected mailbox"`; "Delete module data" entry
- **Reading:** overview tile empty state text "Pin a book"; Storage section usage bar + books vs papers; max upload save → activity entry + MCP tool; library/highlights "Load more"
- **Assistant:** "Edit dashboard" button in Settings › Voice briefing; MCP token rotate → activity entry; sources/rules "Load more"
- **Reminders:** Notifications/Reminders sections use the page Save pill; `InfoTip` role; reminders widget list should scroll instead of clip
