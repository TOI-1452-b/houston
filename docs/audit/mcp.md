# Audit: Reading, Assistant & MCP (VITA-100, 101, 102, 115, 116, 103, 104, 107, 108, 109, 110, 111, 112, 139)

Branch `claude/audit-mcp-c63136`, audited 2026-12-08 against `docs/tickets/VITA-*.md`.

Legend: **✔** already met · **fixed** was missing or partial, fixed on this branch · **needs-human** needs a real key, Claude Desktop, Docker/Coolify or another module's owner.

How it was checked: code read per criterion; MCP exercised live on `localhost:3102/mcp` with a fresh token (raw JSON-RPC: `tools/list` = 127 tools, `resources/list`, `resources/read`, about 60 tool calls across core, news, urgency, projects, reading, assistant, layout); a generated 45-page PDF uploaded, processed by the worker, read through MCP and deleted; Reading, Assistant and Settings pages checked in the browser.

## Schema changes (coordinator: run `pnpm db:generate` at integration)

- `mcp_calls`: new nullable `input_tokens`, `output_tokens`, `cost_usd` (VITA-116).
- `summary_jobs`: new `usage_logged boolean not null default false` (usage is logged once per job).

## Shared files touched (small, additive)

- `src/db/schema/core.ts` (the `mcp_calls` columns above).
- `src/server/news/queries.ts` (`saveNewsToReading` now downloads the PDF via Reading's `addBookFromUrl`).
- `src/mcp/tools/news.ts` and `src/mcp/tools/projects.ts`: VITA-103/107/108/109/110 name these tools.
- `src/instrumentation.ts` (new): refuses well-known RustFS credentials in production and creates the bucket on boot.
- `README.md`: RustFS backup and restore, plus the S3 overrides.

---

## VITA-103 · MCP server for Claude Desktop

| Criterion | Status | Notes |
|--|--|--|
| Streamable HTTP at `/mcp`, `Authorization: Bearer` | ✔ | Verified live. A wrong or old token gets 401. |
| Core tools `get_overview`, `get_urgent`, `search_news`, `list_tasks`, `add_task`, `update_task`, `update_project`, `reading_progress`, `set_reading_goal` | fixed | `get_urgent` and `search_news` did not exist. Added in `src/mcp/tools/news.ts`: urgent items with score, tier, rule and reason, optionally with the important tier; text search with category and since/until. |
| All writes through the service layer with actor `claude_mcp`, shown in activity | fixed | Projects, news "make task", calendar and settings already logged. Reading, urgency and source writes did not. New `ToolResult.activity` is written centrally by `runTool` with actor `claude_mcp` ("… by Claude · MCP"). |
| Every call logged in `mcp_calls` (tool, short args, ok/error) | ✔ | Status is ok, error or denied. Args are redacted and scrubbed. |
| Short tool descriptions; IDs can also be names ("TT Combinator") | fixed | News tools only took numeric ids. Rules, sources, `make_task_from_news.projectId`, `list_news.sourceId` and `refresh_feeds.sourceId` now accept names. Reading titles now go through `requireRef`. |
| README has the Claude Desktop config snippet | ✔ | README, "Claude Desktop (MCP)" section. |
| Tested end to end from Claude Desktop | needs-human | Checked with raw JSON-RPC over Streamable HTTP, not the Desktop app. Paste the config from Settings › Claude & MCP. |

## VITA-107 · MCP guardrails

| Criterion | Status | Notes |
|--|--|--|
| Secrets denylist in one place; settings tools only `{name, status}` | ✔ | `src/mcp/guardrails.ts`: secret-looking keys are dropped and real secret values scrubbed from every response and from the log. `get_settings` and `list_env` checked live. |
| A test calls every tool and fails on any secret value | ✔ / fixed | `src/mcp/secrets.test.ts` existed. **Fixed:** it called every write that accepts `{}`, so each test run reset the dashboard, created a note, regenerated covers, unpinned the book and fetched feeds. It now calls only no-op writes. Added checks for unique tool names and for a preview on every delete tool. |
| Destructive tools need `confirm: true`; without it they return a preview | fixed (own modules) / needs-human (others) | No delete tool had a `preview`, so the answer was just "see arguments". Added real previews (what would be deleted, counts, deep link) to `delete_book`, `delete_highlight`, `delete_urgency_rule`, `delete_source`, `delete_project`, `delete_milestone`, `delete_task` and `delete_checklist_item`, all verified live. The generic fallback now echoes the arguments. **Owners of calendar, notes and reminders:** add `preview` to `delete_event`, `delete_note` and `delete_reminder`; they are allow-listed in the test until then. |
| No `rotate_*` tools | ✔ | `toolPolicyViolation` hides them; tested. |
| Deep links in every response that names an object | fixed | Nested `link` values were not made absolute. `absolutizeLinks` now rewrites them at any depth. Each item in `list_books`, `list_files` and `list_highlights` carries `/reading?book=…&page=…`. `reading_progress` links to the pinned book and page. `get_summary_status` and `save_news_to_reading` link to the book. |
| Names or IDs; ambiguous names return candidates | fixed | New `RefError`/`requireRef`: the server answers `{ error, data: { candidates } }` (verified live: "Coolify" matches 2 rules). Reading took the shortest substring match; it now returns candidates. Projects already listed the ambiguous names in the error message (no ids). |
| Every write through the same service layer with `claude_mcp`, in activity | fixed | See VITA-103. |
| Rate limit 60 per minute; short errors that say what to change | ✔ | Verified live: call 61 returns "Rate limit: 60 calls per minute. Try again in N s." |

## VITA-108 · MCP News & urgent

| Criterion | Status | Notes |
|--|--|--|
| Every News UI action has exactly one tool | ✔ | stats, top, list, item, dismiss, restore, make task, save to reading, refresh. |
| `make_task_from_news` writes "Task created from news by Claude · MCP" | ✔ | Verified live in `get_activity`. Now also accepts a project name. |
| Responses include deep links | ✔ | Items carry `/news?item=…`. `save_news_to_reading` now links to the book. |
| `save_news_to_reading` for arXiv / PDF links | fixed | It only created a book row with no file, which nothing ever filled. It now downloads the PDF (`addBookFromUrl`: dedupe, text, cover) and falls back to a link-only row if the download fails. |

## VITA-109 · MCP urgency engine & sources

| Criterion | Status | Notes |
|--|--|--|
| "Add a rule for anything about Coolify security, weight 2" → rule appears in the UI | ✔ | Verified: `add_urgency_rule`, then the row shows on /assistant. |
| `test_urgency_settings` never changes stored scores | ✔ | Read-only path (`testUrgencySettings`), marked `readOnly`. |
| Model is the only AI setting writable via MCP; no API key | ✔ | Enforced by `toolPolicyViolation` and the secrets test. |
| Delete rule / delete source need `confirm` | fixed | Previews added; names accepted; activity logged for every rule and source write. |

## VITA-110 · MCP Projects, milestones, tasks

| Criterion | Status | Notes |
|--|--|--|
| Core tools kept and extended, not duplicated | ✔ | One `list_tasks`, `add_task`, `update_task`, `update_project`. |
| "Behind plan" and at-risk exactly as the UI computes them | ✔ | Same `svc.getProject` / `getProjectStats` as the pages. |
| Every write shows as "Claude · MCP" in activity | ✔ | Service ctx `{ actor: "claude_mcp" }`; verified live. |
| Deletes need `confirm` | fixed | Previews for project, milestone, task and checklist item. |
| Note | needs-human | `toggle_checklist_item` exists in both projects and notes; only the projects one is exposed, and the server now logs a warning. **Notes owner:** rename it, e.g. `toggle_note_checklist_item`. |

## VITA-111 · MCP Reading

| Criterion | Status | Notes |
|--|--|--|
| All tools in the table | ✔ | 18 tools, plus the VITA-116 file tools. |
| `reading_progress` returns the same numbers as the overview tile | ✔ | Both use `readingStats()`. |
| Position set via MCP shows in the reader on next open | ✔ | Verified: `set_reading_position` to page 12, and /reading opens the PDF at 12 / 45. |
| Writes in activity, names with candidates, delete previews | fixed | See VITA-107. |

## VITA-112 · MCP Overview, Assistant stats, Settings

| Criterion | Status | Notes |
|--|--|--|
| Tools `get_overview`, `get_assistant_stats`, `list_mcp_calls`, `list_mcp_tools`, `get_settings`, `update_settings`, `list_env` | ✔ | |
| Changing the time zone via MCP changes "due today", streaks and greeting time | fixed | The greeting and projects already used `profile.timezone`. Reading hard-coded Europe/Berlin. `src/server/reading/time.ts` now follows `profile.timezone` (default Europe/Berlin, as VITA-101 wants). Verified live: switching to Pacific/Auckland moves the greeting to "Good morning", the date to the 9th, and Reading "pages today" to 0. |
| `get_settings` and `list_env` pass the secrets test | ✔ | |

## VITA-116 · MCP summarize a stored PDF

| Criterion | Status | Notes |
|--|--|--|
| Tools `list_files`, `get_file_outline`, `get_file_text` (≤ 20 pages, markers), `summarize_file`, `get_summary_status` | ✔ | Verified live on an uploaded 45-page PDF (outline in blocks of 20; text 21–40 with "Next: fromPage 41"). |
| MCP resource `cc://files/{id}` | ✔ | `resources/list` and `resources/read` verified. |
| "Summarize the pinned book in 5 bullet points" end to end from Claude Desktop | needs-human | The no-key path was verified live (outline + first chunk + instructions). The key path is covered with a mocked client in `src/server/reading/summarize.test.ts`. |
| Chapter summary of a 400-page book < 60 s with a key; second call from cache | ✔ (mocked) / needs-human (real) | The test runs a 380-page chapter: 26 Haiku chunks, at most 4 in parallel, then 1 Sonnet pass. The result is cached in storage; the second call makes no model call. Real latency needs a key. |
| Each call logged in `mcp_calls` with tokens used and cost estimate | fixed | `mcp_calls` had no usage columns. Added them, plus `ToolResult.usage`. `summarize_file` and `get_summary_status` log a job's usage exactly once (`claimJobUsage`). `list_mcp_calls` returns `usage: {input, output, costUsd}`; "token" keys would be redacted. |
| Secrets rules apply; content only sent to Anthropic with a key | ✔ | Tested: the no-key path sends nothing to the client. Scanned PDFs get a clear message (tested). |

## VITA-104 · Assistant section

| Criterion | Status | Notes |
|--|--|--|
| Breadcrumb, "Connected · Claude Desktop" chip | ✔ | The chip shows the client name from MCP `initialize`. |
| KPI cards: MCP calls today, threshold, active rules, items scored today | ✔ | Checked in the browser. |
| Urgency card: prompt, rules table, + Add rule, threshold 50–100, model | ✔ | |
| Notify: push at 90+, daily digest, off | needs-human | Stored, but `src/server/notify/tasks.ts` pushes at the urgency threshold and ignores `notifyMode`. That file belongs to the notify/reminders owner. Fix there: read `urgencySettings.notifyMode` (push only at score ≥ 90 for "push", skip for "off", digest for "digest"). |
| "Test on last 24 h" shows tier counts before saving | ✔ | Read-only. A draft threshold re-tiers the counts; draft rules show match counts only. |
| MCP card: endpoint, masked token with Rotate (old token stops at once), tool chips, Copy config | ✔ | Rotation verified: the old token got 401 right away, the new one 200. |
| Sources card: category, interval, + RSS (validated first), pause / delete | ✔ | |

## VITA-139 · Voice briefing

| Criterion | Status | Notes |
|--|--|--|
| Mic states: idle, thinking, speaking; caption card; Esc / click stops; reduced motion | ✔ | Code and CSS match. The animations need eyes (see last row). |
| Settings: prompt with variables and Reset; categories greyed out when the widget is not on the dashboard, choice kept; engine, voice, language, length, speed, model; caption switch; Preview | ✔ | Grey-out verified: removed the Notes widget via MCP, Settings showed "Not on dashboard", then added it back. **Fixed:** the default prompt hard-coded "60 seconds of spoken English" against the Language and Length settings. |
| Snapshot covers the enabled categories | fixed (calendar, reminders, notes) / needs-human (mail) | Calendar, Reminders and Notes had no loader, so turning them on did nothing. Added read-only loaders in `briefing/providers.ts`: next 3 events (from calendar's own `getRange`, recurrences expanded) and today's free time; overdue and later-today reminders; pinned and recent note titles. Verified against the DB. Mail: add one `EXTRA_PROVIDERS` line once the mail module lands. |
| Only the snapshot (titles, times, names) is sent; unit-tested per category | fixed | New formatters `formatCalendar`, `formatReminders` and `formatNotes` never include notes text, attendees or bodies. Unit tests added. |
| `briefings` table; Recent briefings (last 20); 2-minute cache | ✔ | |
| MCP `get/update_voice_briefing_settings`, `get_briefing_text` | ✔ | Without a key the tools return a short error with a Settings link. |
| With only the Anthropic key, plays with the browser voice for free | needs-human | Needs a key and ears. |
| Speech starts < 3 s (OpenAI TTS) / < 5 s (browser) | needs-human | The natural-voice path (OpenAI TTS since 2026-12-09) downloaded each sentence's whole audio before playing it, which is likely slower than 3 s. If so: play the `/api/voice/tts` stream through an `<audio>` element and `createMediaElementSource` → AnalyserNode. |
| Animation matches the design | needs-human | |

## VITA-115 · PDF storage on RustFS

| Criterion | Status | Notes |
|--|--|--|
| Pinned image, `/data`, volume, no published ports, console off, healthcheck, `depends_on: service_healthy` | ✔ | `docker-compose.yml`. The volume is named `rustfsdata`, not `rustfs-data`. Not renamed, because existing deployments would lose data. |
| Credentials from Coolify; never the default; the app refuses to start with it | fixed | Only `rustfsadmin` was rejected, and only on first storage use. Now `src/instrumentation.ts` refuses well-known credentials (`rustfsadmin`, the dev fallbacks `houston` / `houston-secret`, `minioadmin`) at server start in production. |
| Bucket created on boot | fixed | It used to be created lazily on the first storage call; now `register()` creates it. The bucket is called `houston` (project rename), not `command-center`. |
| Storage interface, S3 + lib-storage multipart, path-style, us-east-1 | ✔ | |
| Alternative S3 targets documented | fixed | README section. |
| Object layout, upload flow (magic bytes, 200 MB, SHA-256 while streaming, dedupe), `text_status` | ✔ | The upload route is `/api/reading/books`, not `/api/books`. |
| `GET …/file` with Range, private short cache, no presigned URLs | ✔ | Verified: `206`, `content-range: bytes 0-99/15259`, `cache-control: private, max-age=300`. |
| Delete leaves no objects | ✔ | Verified: `books/4/` had 4 objects before `delete_book` and 0 after. |
| Backup of the RustFS volume in README | fixed | Backup and restore commands added. |
| A 150 MB upload keeps web under ~200 MB; RustFS not reachable from outside; `docker compose up` in Coolify | needs-human | The Reading session measured 170 → 307 MB peak RSS under `next start` (it attributed the extra to GC lag, not buffering). Needs a container memory check. |

## VITA-100 · PDF library

| Criterion | Status | Notes |
|--|--|--|
| "+ Upload PDF" pill, streamed into RustFS | ✔ | |
| Page count and metadata read on upload; user can fix them | ✔ | Verified: title and author taken from the PDF Info. |
| Library card: title, progress bar, %; finished books dimmed | ✔ | |
| Pin / unpin, only one pinned | ✔ | Unique partial index. |
| arXiv items "Save to Reading" | fixed | See VITA-108: it now downloads the PDF. |
| Delete removes the file, positions, sessions and highlights | ✔ | |

## VITA-101 · Reading section

| Criterion | Status | Notes |
|--|--|--|
| Breadcrumb, 4 KPI cards, reader card (pdf.js, prev/next/zoom/pin, `12 / 45`, arrow keys) | ✔ | Checked in the browser with the uploaded PDF. |
| Position saved (debounced), restored across devices | ✔ | Stored on the server. |
| Session after ≥ 20 s on a page; pages per day in `reading_sessions` | ✔ | |
| Highlights, goal card, 28-day heatmap | ✔ | |
| Streak in Europe/Berlin | ✔ | Default zone. It now follows `profile.timezone` when changed (VITA-112). |

## VITA-102 · Book cover

| Criterion | Status | Notes |
|--|--|--|
| Page 1 rendered at 2:3, ~240 px wide, as `cover.webp` | fixed | It rendered 320×480; now 240×360. |
| Generated cover (Claude picks color and shape; Inter Tight / mono; no gradient), "real cover" check, Use page 1 / Generate / Regenerate, `cover_source` | ✔ | Without a key it falls back to a deterministic cover. Claude's choice needs a key (needs-human). |
| Overview tile: cover, title, author, "Cover from page 1" / "Cover made by Claude" | ✔ | M size as specified. The S size deliberately uses the short form. |

---

## Follow-ups for other owners

1. Calendar, notes and reminders: add `preview` to `delete_event`, `delete_note` and `delete_reminder` (remove them from `KNOWN_NO_PREVIEW` in `src/mcp/secrets.test.ts`).
2. Notes: rename the duplicate `toggle_checklist_item`.
3. Notify: honor `urgency.notifyMode` (VITA-104).
4. Mail: register a voice-briefing loader (titles, senders and times only).
5. Coordinator: `pnpm db:generate` for the new columns.
