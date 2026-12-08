# VITA-119 · Calendar sync engine: one event model for all providers, duplicates, conflicts, write-back

Milestone: 8 · Calendar
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center` (`worker/` + service layer). Private project, not VITA.

## Goal

One engine that all calendar connectors plug into. The UI and MCP only ever talk to this engine, never to a provider directly.

## Data model

* `calendar_accounts`: provider (`google`, `microsoft`, `icloud`, `proton`), label, encrypted credentials (tokens / app password / ICS link), status, last sync, last error
* `calendars`: account, remote id, name, **alias**, **color** (user choice), visible, `can_write`, is_default_target
* `events`: calendar, remote id, etag/change key, title, start/end (UTC + original time zone), all-day, recurrence rule + exceptions, location, video link, attendees, my response, notes, `busy_blocker_of` (if created by the blocker feature), `merged_into` (duplicate group)
* `sync_state`: per calendar the provider cursor (Google sync token, Graph delta link, CalDAV sync-token/ctag, ICS ETag)
* `outbox`: pending writes (create, update, move, delete) with retries

## Sync

- [ ] Incremental sync per provider cursor; full resync when a cursor expires
- [ ] Recurring events: store the rule once, expand on read; exceptions and cancelled instances handled
- [ ] Everything stored in UTC, shown in the user's time zone (Settings)
- [ ] Push where available (Microsoft webhooks), else polling: Google 2 min, iCloud 5 min, Proton 15 min; "Sync now" button
- [ ] Writes go through the **outbox**: the event shows at once in the UI ("saving…"), then is written to the provider; on failure it is marked with the error and retried 3×

## Clarity features (engine side)

- [ ] **Duplicate merge:** same meeting in several calendars (same iCal UID, or same title + start + end ± 1 min) → one group, shown as one block with all source badges
- [ ] **Conflict detection:** overlapping events from different calendars (excluding all-day, declined and busy blockers) → `conflicts` list, used by page, overview tile and MCP
- [ ] **Smart target calendar:** rules like "weekdays 09–18 → Microsoft · Work, otherwise → Google · Personal"; fallback = default calendar
- [ ] **Busy blockers** (v2, see v2 ticket): rule engine that mirrors events as private "Busy" blocks into other calendars; Proton can only be a source

## Acceptance criteria

- [ ] Adding a connector only means implementing one interface (`listCalendars`, `pullChanges`, `create`, `update`, `delete`, `capabilities`)
- [ ] 2 000 events across 4 accounts load the week view in < 200 ms
- [ ] Credentials are encrypted and in the secrets denylist (VITA-107)
