# Audit · Calendar, Notes, Reminders (PIM)

Branch `claude/audit-pim-cc23ff`, audited 2026-12-08 against `docs/tickets/VITA-119…125, 133, 135…138` (VITA-134 is canceled).

Legend: ✔ already met on `main` · **fixed** implemented in this audit · needs-human = the code path exists and is tested with mocked providers, but a real Google / Microsoft / iCloud / Proton / Telegram account (or a manual artefact such as screenshots) is needed to confirm it.

Checks on this branch: `pnpm lint`, `pnpm typecheck`, `pnpm test` (243 passed, 4 skipped: DB-only suites) and `pnpm build` pass. `/calendar`, `/notes` and `/reminders` were checked in the browser (desktop width, plus 375 px for the calendar).

## Summary of fixes

- **Calendar:** README "Calendars" section with the Google 4-step setup plus Microsoft, iCloud and Proton (screenshots still need a real account); busy blocker eligibility tests; keyboard handler no longer throws for non-element event targets; 2 000-event week load measured at 10–38 ms.
- **Notes:** PDFs open in an in-app reader; locking removes clear-text history and refuses new uploads; locked notes expose only title and `locked` over MCP; sketches readable as SVG over MCP; every MCP write recorded in history; `delete_note` preview; links on error responses; empty `create_note` refused.
- **Reminders / Telegram:** atomic claim of queue rows (never sends twice); held alerts skipped when the reminder was done, snoozed, paused or deleted meanwhile; stale rows skipped after the widget returns; batches split in groups of 10; correct mail mark-done link for snoozed reminders; Telegram buttons tied to the occurrence; any reply stops nagging; undeliverable alerts logged; Reminders page refreshes live.

## Calendar (milestone 8)

### VITA-119 · Sync engine

| Criterion | Status | Note |
| -- | -- | -- |
| Data model (accounts, calendars, events, sync_state, outbox) | ✔ | `src/db/schema/calendar.ts` (plus target and blocker rule tables) |
| Incremental sync per cursor, full resync when the cursor expires | ✔ | `src/server/calendar/sync.ts`; `CursorExpiredError` from Google 410, Graph 410, CalDAV invalid token (tested) |
| Recurring: rule stored once, expanded on read, exceptions and cancelled instances | ✔ | `recurrence.ts`, `getRange()` (exdates, `masterId` exceptions) |
| Stored in UTC, shown in the user's time zone | ✔ | `profile.timezone`, `config.ts` / `time.ts` |
| Push (MS webhooks) else polling 2 / 5 / 15 min; "Sync now" | ✔ | `PROVIDER_POLL_SECONDS`, `/api/calendar/microsoft/notify`, Sync now in the Calendars card |
| Writes through the outbox, "saving…", error + 3 retries | ✔ | `outbox.ts` (`MAX_ATTEMPTS = 4` = first try + 3 retries, backoff) |
| Duplicate merge (iCal UID or title+start+end ±1 min) | ✔ | `pure.ts mergeDuplicates` (tested) |
| Conflict detection (no all-day, declined, blockers) | ✔ | `pure.ts detectConflicts` (tested); page, tile and MCP use it |
| Smart target calendar rules, fallback default | ✔ | `pickTargetCalendar` (tested), rules card on the page |
| Busy blocker rule engine, Proton only as source | ✔ | `blockers.ts`; **fixed:** added `blockers.test.ts` (loop prevention, declined, all-day, work hours across DST) |
| One connector interface (`listCalendars`, `pullChanges`, `create`, `update`, `delete`, `capabilities`) | ✔ | `connectors/types.ts` |
| 2 000 events across 4 accounts → week view < 200 ms | ✔ | Measured in this audit: 2 000 events over 4 accounts, `listCalendarViews` + `getRange` for a week = 10–38 ms (first call 38 ms) |
| Credentials encrypted and in the secrets denylist | ✔ | `encrypt()` in `accounts.ts`; `credential` matches `SECRET_KEY_PATTERN` in `src/mcp/guardrails.ts`; MCP output never includes the column |

### VITA-120 · Google

| Criterion | Status | Note |
| -- | -- | -- |
| Own OAuth client, `syncToken`, 410 → full resync, insert / patch / move / delete, keep iCalUID | ✔ | `connectors/google.ts` + `google.test.ts` (mocked HTTP) |
| Setup guide with ⓘ in the connect dialog | ✔ | `ConnectDialog.tsx` |
| Connect, pick calendars, events within 1 min | needs-human | Code path done and tested with mocks; needs a real Google account |
| Two-way create / edit / delete | needs-human | Same: mocked tests pass, real account needed |
| Revoked token → "Reconnect", events stay visible | ✔ | `ReconnectError` → account status `reconnect`, events untouched; tested in `oauth.test.ts` / `google.test.ts` |
| README section with screenshots of the 4 steps | **fixed** (text) / needs-human (screenshots) | Added a "Calendars" section to `README.md` with the 4 Google steps and the Microsoft, iCloud and Proton steps. Screenshots of the Google Cloud console need a real account. |

### VITA-121 · Microsoft

| Criterion | Status | Note |
| -- | -- | -- |
| Delta queries, webhooks to `/api/calendar/microsoft/notify`, renewal, 2 min polling fallback, `onlineMeeting.joinUrl` | ✔ | `connectors/microsoft.ts` + `microsoft.test.ts` |
| Change in Outlook appears within 30 s | needs-human | Webhook needs an https `APP_URL` and a real tenant |
| Subscriptions renew; lost subscription → polling | ✔ | Renewal in the worker job; without a live subscription the account falls back to 120 s polling |
| Two-way create / edit / delete, personal + work | needs-human | Mocked tests pass |

### VITA-122 · iCloud and Proton

| Criterion | Status | Note |
| -- | -- | -- |
| iCloud discovery, sync-collection / ctag+etag, If-Match, retry once on conflict | ✔ | `connectors/icloud.ts` + `icloud.test.ts` |
| Wrong password → "Use an app-specific password" | ✔ | Tested (401 → `ReconnectError` with the hint) |
| iCloud two-way create / edit / delete | needs-human | Mocked tests pass. Known limit: editing a single occurrence of an iCloud series throws a clear message, whole-series edits work |
| Proton: ICS poll every 15 min with ETag, read-only, lock, never a target | ✔ | `connectors/proton.ts`; `can_write=false`; checked in the browser (no Proton in the panel's calendar list) |
| Proton: no edit actions anywhere | ✔ | Panel, hover card, drag and MCP all check `canWrite` |
| Recurring events and time zones match the source app | ✔ (parser) / needs-human (real feed) | `ics.test.ts`; a real Google holiday feed synced 462 events earlier |

### VITA-123 · Calendar page and overview tile

| Criterion | Status | Note |
| -- | -- | -- |
| Tile: big number, x h free, next event, 08–20 day bar with now-line, sync chip | ✔ | `src/widgets/calendar.tsx` |
| Tile: "1 conflict" chip in accent | ✔ | |
| Whole tile links to `/calendar` | ✔ | |
| Header: breadcrumb, Day / Week / Month, ‹ Today ›, + New event | ✔ | Checked in the browser |
| KPI cards (events today, free today, this week, next free hour) | ✔ | Checked in the browser |
| Calendars card (color, alias, account, mode chip, freshness, show/hide, connect, "New events go to") | ✔ | `CalendarsCard.tsx` |
| Week grid scrolls inside the card, now-line, today highlighted, legend with names | ✔ | |
| Own colors (8) and alias | ✔ | Optimistic patch updates grid and legend at once; tile and MCP read the same row |
| Solo (Alt-click / long-press) | ✔ | |
| Sidebar hover dims other events to 0.35 | ✔ | |
| Filter pills, search, ⌘K "calendar: …" | ✔ | `src/lib/search/calendar.ts` |
| Work hours shaded, second time zone, week numbers | ✔ | Settings on the page (`calendar.workHours`, `secondTz`, `weekNumbers`) |
| Hover card (300 ms, Join button), never covers the event, stays in the window | ✔ | `HoverCard.tsx` flips left / below / above and clamps |
| Click opens side panel, Esc closes | ✔ | Checked in the browser |
| Merged duplicates as one block with badges | ✔ | |
| Conflicts: accent outline + chip | ✔ | "2 in conflict" chip seen in the browser |
| Smart target in the new-event form, read-only never offered | ✔ | |
| Click-drag quick create | ✔ | |
| Keyboard T, D/W/M, ← →, N, /, Esc | ✔ | |
| Sync status per account, Reconnect, Sync now | ✔ | |
| Read-only events: lock, no edit actions | ✔ | |
| Phone width: Day view by default, calendars collapse into a pill row | ✔ | Checked at 375 px: redirects to `view=day`, pill row shown |

### VITA-124 · Calendar v2

| Criterion | Status | Note |
| -- | -- | -- |
| Blocker rules per calendar pair, both directions | ✔ | `calendar_blocker_rules`, one rule per pair |
| Private "Busy" block, title / attendees / notes not copied, updates and deletes follow | ✔ | `createBlocker` (private visibility / sensitivity / CLASS:PRIVATE), `reconcileBlockers` after every local write, after every sync and every 10 min |
| Blockers tagged, never mirrored again, hidden from conflicts | ✔ | `busy_blocker_of` + notes marker; **fixed:** test added |
| Proton source only | ✔ | `setBlockerRule` rejects read-only targets |
| "Busy blockers" settings card (rules, on/off, work hours only, skip all-day) | ✔ | `SettingsCards.tsx` |
| Move: drag onto a calendar in the sidebar, or change calendar in the panel | ✔ | Event with attendees opens the panel to confirm |
| Same provider native move; cross-provider create + delete keeping title, time, notes, video link; attendees only after confirmation | ✔ | `moveEvent()`; without confirmation attendees are kept in the notes, not invited |
| Find time: 30 min / 1 h / 2 h, today / this week, work hours, highlighted, click → prefilled event | ✔ | Checked in the browser: 11 slots highlighted in the week |
| Task bars for tasks with a due time | ✔ | `getTaskBars`, thin bars in `TimeGrid` |
| Tasks drawer: drag into the grid → "Focus: {task}" in the smart target, linked; done task → remove block | ✔ | Checked in the browser (auto-block created "Focus: …" in Work and linked the task); panel offers "Remove block" when the task is done |
| Blockers Work → Personal: "Busy" in Google within one sync cycle | needs-human | Engine path tested; needs real accounts |
| Move Google → iCloud keeps all fields, no copy left | ✔ (engine) / needs-human (real accounts) | Copy keeps iCalUID, title, time, zone, rrule, exdates, location, video link, notes; source row and remote event are deleted through the outbox |
| Find time never overlaps a visible calendar | ✔ | `findFreeSlots` tested ("never overlaps busy time") |

### VITA-125 · Calendar MCP tools

| Criterion | Status | Note |
| -- | -- | -- |
| All tools in the table (list_calendars … set_busy_blocker_rule) | ✔ | `src/mcp/tools/calendar.ts` |
| Read-only targets rejected with a suggested alternative | ✔ | |
| User time zone unless passed; responses include the time zone | ✔ | |
| Deep link in every response | ✔ | `/calendar?date=…&event=…` |
| "created by Claude · MCP" in the side panel and activity | ✔ | |
| Ambiguous calendar → options | ✔ | `resolveCalendar` |
| No credentials in any response | ✔ | Plus global `redact()` |
| `create_event` appears immediately and in the provider within one cycle | ✔ (dashboard) / needs-human (provider) | |
| `create_event` with `block_in` → event + blockers in one call | ✔ | |
| `find_free_time` and the page "Find time" return the same slots | ✔ | Both call `findFreeTime()` |

Branch `claude/audit-pim-cc23ff`. The Notes module was already in place: schema, service, API routes, Tiptap editor, React Flow diagrams, perfect-freehand sketches, lock, history, export, widget, MCP tools, search, worker and seed. This audit checked every criterion against that code and fixed the gaps it found. Browser checks ran against the dev server on :3103:

- the PDF reader opens from a PDF attachment
- arrow keys move a diagram node, and the new position is saved
- a note created through MCP (checklist, table, diagram) renders on `/notes/{id}`
- the quick-note widget is on the overview

## Notes (milestone 10)

### VITA-133 · Notes widget, page and editor

#### Widget on the overview

| Criterion | Status | Note |
| -- | -- | -- |
| Sizes S (default in the seed: quick note, up to 3 checklist lines, "+ Jot something…"), M (quick note + 3 latest), L (one pinned note, fully editable) | ✔ | `src/widgets/notes.tsx`, `QuickNoteTile` / `PinnedNoteTile` in `src/components/notes/QuickNote.tsx`; `DEFAULT_DESKTOP` has `notes` at S |
| Typing saves to the Quick note (autosave, no button); Enter adds a checklist line | ✔ | The draft line autosaves after 1 s and Enter commits it; `/api/notes/quick` edits the server copy |
| "Notes →" opens the page; the rest of the tile is for typing (no whole-tile link) | ✔ | Only the label and the title are links |

#### Notes page

| Criterion | Status | Note |
| -- | -- | -- |
| Header: breadcrumb, + New note | ✔ | `Shell` crumbs + `NewNoteButton` (`src/app/(app)/notes/view.tsx`) |
| Left: search (text, #tags, checklist items), folder/tag/type pills, Pinned + Today / This week / Earlier, rows with title, time, snippet, block types | ✔ | `NotesApp.tsx`; the list scrolls inside the card (`ScrollArea`) |
| Right: editor with toolbar, autosave (1 s, "edited x min ago"), created date and tags on top | ✔ | `NoteEditor.tsx` (`SAVE_DELAY = 1000`, `MetaLine`) |

#### Editor

| Criterion | Status | Note |
| -- | -- | -- |
| Text styles Title / Heading / Subheading / Body / Monostyled; bold, italic, underline, strike, highlight (5 colours), links | ✔ | `Toolbar.tsx`, `NamedHighlight` in `extensions.ts` |
| Lists: checklist (round, "move checked to bottom"), bulleted, numbered, dashed; indent / outdent; collapsible sections under headings | ✔ | `moveCheckedToBottom` and `CollapsibleHeadings` in `extensions.ts` |
| Tables: add / remove rows and columns, header row, resize columns, Tab, paste from Excel / Sheets | ✔ | `TableKit` (resizable), table toolbar, TSV paste plugin |
| Diagram block (React Flow): 4 node shapes, labelled arrows, drag to connect, dagre auto-layout, snap to grid, minimap off by default, fit view, dark theme, stored as JSON | ✔ | `DiagramView.tsx`, `src/server/notes/diagram.ts` |
| Sketch block: pen, marker, eraser, lasso, 5 colours, perfect-freehand, mouse / touch / Apple Pencil, vector strokes rendered as SVG | ✔ / needs-human | The code path is complete: pointer events, pen pressure is recorded, `touch-action` is handled. **needs-human:** try it with a real Apple Pencil on an iPad. Stroke rendering now lives in `src/server/notes/sketch.ts` (shared with MCP) |
| Images and files: paste / drop, stored in RustFS `notes/{noteId}/…`, image preview, **PDF opens in the reader** | fixed | PDFs used to open in a new browser tab. They now open in an in-app pdf.js reader with page turning, zoom, download and Esc to close: `src/components/notes/PdfViewer.tsx`, wired into the click handler in `NoteEditor.tsx` |
| Links to dashboard items via `@` or "Link" (chip, click opens) | ✔ | `ItemMention` + `ItemLink` chip that navigates with the router |
| Tags (#), pin, lock (encrypted with a passphrase in the browser, never stored in clear text), folders | fixed | Locking now deletes the note's earlier clear-text versions (`updateNote` in `src/server/notes/service.ts`). New file uploads to a locked note are refused (`src/app/api/notes/[id]/attachments/route.ts`), because files can't be encrypted in the browser. Files attached before locking stay in RustFS unencrypted, which is a known limit |
| Slash menu `/` for all blocks; Markdown shortcuts (`- [ ]`, `#`, `**`, `|` table) | ✔ | `SlashCommand`, `ChecklistShortcut`, `TableShortcuts` |
| Version history (last 30, restore), undo/redo | ✔ | `MAX_VERSIONS = 30`, `HistoryPanel` |
| Export as Markdown, PDF or image | ✔ | `/api/notes/{id}/export`, print stylesheet, `html-to-image` |

#### Data

| Criterion | Status | Note |
| -- | -- | -- |
| Tables `notes`, `note_versions`, attachments in RustFS | ✔ | `src/db/schema/notes.ts` (plus `note_attachments`) |
| Full-text search over title, text, checklist items, table cells (`tsvector`) | ✔ | Generated `search` column + GIN index; `plainText` includes task items and table rows |

#### Acceptance criteria

| Criterion | Status | Note |
| -- | -- | -- |
| A note with checklist, table, diagram and sketch reloads exactly as saved | ✔ | Doc JSON is stored as is; the seed note "Project Atlas" has all four and reloads in the browser |
| Quick note widget and Notes page show the same note live | ✔ | Polling every 3 s + `BroadcastChannel` in both views |
| Diagram editing with mouse and keyboard (Delete, arrow keys move nodes) | ✔ | Checked in the browser: the arrow keys moved node n1 from x 24 to x 80, and the change was saved |
| Removing the Notes widget hides the page and its MCP tools; data stays | ✔ | `requireModule("notes")`, `notesInactive()` on every API route, `exposedTools()` filters by active module |

### VITA-135 · Notes MCP tools

#### Tools

| Tool | Status | Note |
| -- | -- | -- |
| `list_notes` / `search_notes` | ✔ | Folder, tag, pinned, block type, Recently deleted; full-text search incl. checklist items and table cells |
| `get_note` | fixed | Already returned Markdown, checklist indexes, diagram JSON and attachments. Each sketch now also comes back as an SVG image (`svg`) instead of only a stroke count |
| `create_note` / `update_note` | ✔ / fixed | From Markdown (``` ```diagram ``` fences, `<!-- sketch:N -->` keeps sketches). **Fixed:** `create_note` with neither title nor Markdown is now refused; before, every `pnpm test` run (the MCP secrets test calls write tools with `{}`) left an empty "Untitled" note in the dev database |
| `append_to_note` | ✔ | Markdown, checklist, table; at the end or under a heading |
| `add_to_quick_note` | ✔ | |
| `toggle_checklist_item` | ✔ | By index or text |
| `set_table` | ✔ | Replace by index or insert |
| `upsert_diagram` | ✔ | `{nodes, edges}` or text form, dagre auto-layout |
| `delete_note` (`confirm: true`, Recently deleted 30 days) | fixed | Added a `preview` that shows which note would be deleted when `confirm` is missing; the error response now carries a link |

#### Rules

| Rule | Status | Note |
| -- | -- | -- |
| Locked notes: only title and "locked" | fixed | `get_note` already did this. `list_notes` / `search_notes` / write summaries also exposed folder, tags and pinned, so locked notes now return only `{id, title, locked, link}` (`summary()` in `src/mcp/tools/notes.ts`) |
| Sketches can't be drawn via MCP (read as image only) | fixed | No write path exists; `get_note` now returns each sketch as SVG (`src/server/notes/sketch.ts`) |
| Every write shows "edited by Claude · MCP" in the history | fixed | Metadata-only MCP writes (e.g. `update_note` with only `pinned`) used to skip the history. Now every `claude_mcp` write adds a version (`updateNote`) |
| Deep link `/notes/{id}` in every response | fixed | All success responses already had one. Error responses now include it too (or `/notes` when there is no note) |

#### Acceptance criteria

| Criterion | Status | Note |
| -- | -- | -- |
| `upsert_diagram` with the text form gives a readable, auto-laid-out diagram | ✔ | Checked: "Request -> Approval -> Data room; Approval -.-> Escalate (48 h)" gave 4 nodes and 3 edges, laid out left to right with a dashed escalation arrow, shown in the browser |
| A note created via MCP with a table and checklist renders correctly | ✔ | Created through the tool handlers and opened on `/notes/{id}` (checklist with ticked item, table with header, diagram). The test notes were removed afterwards |

### Tests

- `src/server/notes/sketch.test.ts` (new): stroke outline, SVG output, marker opacity, escaping
- The existing `src/server/notes/notes.test.ts` covers doc helpers, Markdown round trip and the diagram parser and layout

Status key: ✔ already met · **fixed** implemented in this audit · needs-human requires a real bot, phone or mailbox (code path implemented and covered by mocked tests).

## Reminders (milestone 11)

### VITA-136 · Reminders widget, page and scheduling

#### Widget
- ✔ Sizes S (due today, "x overdue" chip, next 2 with time and channel), M (+ next 5 and quick add), L (today as a timeline): `src/widgets/reminders.tsx`.
- ✔ The whole tile opens `/reminders` (full-size link overlay).

#### Page
- ✔ Header breadcrumb and natural-language quick add with a parsed chip before saving; local parse (chrono-style parser + RRULE) first, Anthropic only when the local parser finds no time: `src/components/reminders/QuickAdd.tsx`, `src/server/reminders/ai-parse.ts`, `src/server/reminders/lib/parse.ts`.
- ✔ KPI row: overdue, due today, scheduled, delivery rate over 30 days (`reminderKpis`).
- ✔ List grouped Overdue / Today / Upcoming / Done with All, Today, Recurring, WhatsApp, Telegram and Mail filter pills. Each row shows title, next time, repeat rule, linked item and channels: `ReminderList.tsx`.
- ✔ Detail panel on the right with a fixed header and its own scroll area. Uses the VITA-118 layout (Shell, Page, CardRow).
- **fixed** Changes made elsewhere (Telegram button, mail link, MCP) now appear on the open page within about 4 s without a reload. The page polls a cheap version marker and refreshes only when it changes: `src/components/reminders/LiveRefresh.tsx`, `remindersVersion()` in `src/server/reminders/service.ts`, `versionAction` in `src/app/(app)/reminders/actions.ts`. Checked in the browser: snoozing via the service with `via: "telegram"` updated the open page by itself.

#### Detail panel settings
- ✔ When: date, time and time zone (default from Settings › Profile).
- ✔ Repeat: Never, Daily, Weekdays, Weekly (days), Monthly (day or "2nd Tuesday"), Yearly, Custom (every N units, or an interval in a window): `lib/repeat.ts`, `lib/rrule.ts`.
- ✔ Ends: never, on a date, after N times (UNTIL/COUNT).
- ✔ Preview line with the next 3 occurrences.
- ✔ Channel switches (several allowed). The default comes from the Settings › Notifications "Reminders" row (`defaultReminderChannels`).
- ✔ Alerts: at time, 10 min, 1 h, 1 day, custom; several allowed.
- ✔ "If I don't react": nag every X min, max N times, only on Telegram (`dueAlerts` + scheduler filter).
- ✔ Quiet hours: alerts are held until quiet hours end unless "Always send" is on (`quietHoursEnd`, test in `schedule.test.ts`).
- **fixed** A held alert is no longer sent if the reminder was marked done, snoozed, paused or deleted while it waited. Before this fix, a quiet-hours alert could still go out at 07:00 after the reminder was done at 06:00. Fixed by `obsoleteReason()` in `src/server/notify/plan.ts`, applied in `processQueue` (`src/server/notify/queue.ts`); the row becomes `skipped` and the delivery log says why.
- ✔ Details: message, link chip to a task, note, event or mail.
- ✔ Actions: Done, Snooze (10 min, 1 h, tomorrow 09:00, custom), Pause, Duplicate, Delete.
- ✔ Delivery log, collapsed by default, showing channel, status, retries and the action taken ("Marked Done from Telegram").
- **fixed** The delivery log now also records an alert that could not go out because no channel was ready and Mail was not set up. Before, nothing was logged. The entry is logged once per alert, with an idempotent key: `runReminderScheduler` in `src/server/reminders/service.ts`.
- ✔ Created and updated time with who did it ("by Claude · MCP").

#### Data and scheduling
- ✔ Tables `reminders` and `reminder_deliveries` with every field from the ticket, plus the shared `notifications` queue: `src/db/schema/reminders.ts`.
- ✔ Repeat rules are stored as RFC 5545 RRULE bodies and expanded in wall time of the reminder's zone, so they survive DST changes.
- **fixed** Never sends twice. Idempotent keys were already in place. In addition, queue rows are now claimed atomically (`pending → sending`) before sending, so the worker and a "send now" path (test button, MCP) can't both send the same row. `sendNow` inserts its row already claimed. A row stuck in `sending` after a crash is marked failed and never resent: `claim()`/`release()` in `src/server/notify/queue.ts`. (Schema change is only to a status comment and the `NotifyAction` JSON type, so no migration is needed.)
- ✔ Retry with backoff (1, 5, 15 min, 3 tries). After the final failure a chat channel falls back to Mail, and this is logged in the delivery log and shown under Settings errors.
- ✔ / **fixed** Batching: rows on the same channel that are due in the same tick go out as one message. Before, batches were capped at 10 and the rest waited for the next tick; now they are split into batches of 10 in the same tick (`planBatches`, tested in `src/server/notify/plan.test.ts`).
- **fixed** Mail "Mark done" links and Telegram buttons now refer to the series occurrence (`occ`) and keep the effective due time separately (`due`). Before, a snoozed reminder's mail link wrongly showed "already done". `NotifyAction` type, scheduler actions, `format.ts`.

#### Acceptance criteria
- ✔ "Every Monday at 09:00, 10 min before" arrives at 08:50 and 09:00 Berlin time on both sides of the DST change (22 and 29 Mar 2027). Covered by `schedule.test.ts` ("acceptance: every Monday 09:00…"), which simulates the worker ticking every minute, and by `lib.test.ts`. Also checked once end to end against the database: the scheduler queued exactly `a10` at 08:50 and `a0` at 09:00 for both weeks, and a second tick in the same minute queued nothing.
- ✔ / **fixed** Done and Snooze from the page, the mail link or Telegram all go through the same service, so the reminder updates everywhere. The open page now refreshes live (LiveRefresh, above).
- ✔ Turning a channel off in Settings shows a warning on reminders that only use that channel, in the list ("! channel off") and in the detail panel, including whether it falls back to Mail (`channelWarning`).
- ✔ Removing the widget stops all reminder sends: the worker only runs `reminders:*` jobs while the module is active (`worker/index.ts`, `worker/jobs/reminders.ts`). Reminders stay. **fixed** When the widget is added back, queued rows older than 6 h are skipped instead of being sent in a burst, and recurring reminders move on to their current occurrence (`QUEUE_STALE_MS`, `obsoleteReason`).

### VITA-137 · Telegram channel

#### Setup (Settings › Notifications)
- ✔ Bot token field with an ⓘ popover (BotFather `/newbot`, paste the token, Link chat + `/start`) and a link to the bot tutorial: `src/components/reminders/NotificationsForm.tsx`, `src/app/(app)/settings/sections/notifications.tsx`.
- ✔ Link chat: a one-time code (`/start 4F7K`) valid for 15 min. The first chat that sends it is linked and the code is used up; all other chats are ignored. **fixed** (tests): `src/server/notify/telegram.test.ts` covers linking, a wrong code, and a reused code.
- ✔ Send test button and a linked / not linked status chip.
- ✔ The token is stored encrypted (`setSetting`, `telegram.botToken` is in `SECRET_SETTING_KEYS`) and is scrubbed from error messages.

#### Sending
- ✔ `sendMessage` with short text, time and a deep link; respects "Short content".
- ✔ Inline buttons: Done · Snooze 1 h · Tomorrow 09:00 for reminders; Done · Open for tasks. **fixed** The callback data now includes the occurrence (`r:done:<id>:<occ>`, under 64 bytes), so pressing Done on an old message can't complete a newer occurrence ("Already handled").
- ✔ Text replies: `done`, `snooze 30m`, `tomorrow`, `tomorrow 10:00` (`reply.ts`, tested).

#### Receiving replies
- ✔ Webhook `POST /api/telegram/webhook/{secret}` checks the path secret and the `X-Telegram-Bot-Api-Secret-Token` header with constant-time comparison, and is public in the auth proxy. Without https, or if `setWebhook` fails, it falls back to long polling in the worker. **fixed** (tests): webhook registration, verification and the polling fallback are tested with mocked fetch.
- ✔ After a button press, the message is edited ("✓ Done 09:03"), the reminder is updated, and the delivery log gets an entry. **fixed** (test): mocked `editMessageText` call.
- ✔ / **fixed** Nag mode stops on a reply. Buttons and understood commands already stopped it. Now any reply to a reminder message stops it too, even one the bot doesn't understand ("on my way"): `handleUpdate` in `src/server/notify/telegram.ts`.

#### Acceptance criteria
- needs-human: fresh setup in under 2 minutes using only the ⓘ steps. This needs a real BotFather token and a phone; the UI flow (token → Link chat → code → status poll) is implemented.
- needs-human: Done in Telegram marks the reminder done on the page within a few seconds. The webhook path updates immediately and the polling path within the 5 s poll tick; the page now refreshes live (LiveRefresh). The handler is tested with mocks, but the round trip needs a real bot.
- ✔ Messages from any other chat are ignored and logged (an `inbound_ignored` row plus a console warning). **fixed** (test).

### VITA-138 · Reminders MCP tools

- ✔ All tools exist: `list_reminders`, `get_reminder`, `create_reminder`, `update_reminder`, `complete_reminder`, `snooze_reminder`, `pause_reminder`, `resume_reminder`, `delete_reminder` (`destructive: true`, so `confirm: true` is required) and `send_test_reminder`, plus notification settings tools: `src/mcp/tools/reminders.ts`. They are only listed while the module is active.
- ✔ Replaces `notify_me`: there is no `notify_me` tool, and `create_reminder` is described as the tool for any "remind me" or "message me now" request, so the reminder shows on the page and in the log.
- ✔ Channels that aren't set up are refused with a clear message ("Telegram is not linked yet, see Settings › Notifications."), or "turned off in Settings" when the channel is switched off (`channelNotReadyMessage`).
- ✔ Every write is stored with `claude_mcp` and shows "by Claude · MCP". Every response has a deep link (`/reminders/{id}`).
- ✔ No channel secrets are returned: settings tools return only status, masked phone numbers and labels. Global MCP redaction (VITA-107) applies on top.
- ✔ "Every weekday at 08:00 via Telegram" creates `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR` with channel Telegram (`lib.test.ts` "every weekday at 08:00 via Telegram").
- ✔ `list_reminders` with `day: "tomorrow"` uses the local day bounds in the user's time zone (`startOfLocalDay(now, tz, 1)`).

### Tests added
- `src/server/notify/telegram.test.ts`: linking, other chats ignored and logged, Done/Snooze/Tomorrow buttons and message edit, stale-button guard, text replies and nag stop, webhook secret check, polling fallback. All use mocked fetch and stores.
- `src/server/notify/plan.test.ts`: batching, and skipping obsolete or stale queued alerts.
- `src/server/notify/notify.test.ts`: buttons carry the occurrence and stay within Telegram's 64-byte limit.
