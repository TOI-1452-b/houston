# Mail: how syncing works (first import, rate limits, older mail)

## First import

A new mailbox imports the **last 12 months** by default (*Mail settings › Sending › First sync*:
30 days … 5 years). Newest mail comes first, so the inbox fills from the top while older mail keeps
arriving. While it runs, the mailbox card and the inbox sidebar show **"Importing mail… N so far"**.

The worker syncs each account every 2 minutes; while an import is running it continues on every
tick (15 s), up to 40 s per tick. The cursor is saved after every page, so a restart, a deploy or a
rate limit resumes exactly where it stopped. *Sync now* runs one 15 s slice right away.

### Gmail (Gmail API)

Gmail allows 250 quota units per user per second (`messages.get` and `messages.list` cost 5,
`history.list` 2, `messages.send` 100). Houston paces each account with a token bucket at
**100 units/s** (about 20 messages/s, 200-unit burst), fetches 4 messages in parallel and works in
batches of 10, so it stays well below the limit and leaves room for sending.

- The import walks `messages.list` with `after:<since>` one page (≤ 100 ids) at a time. The date
  range is pinned when the walk starts (page tokens belong to one query).
- `sync_state` keeps `pendingHistoryId` (recorded when the import began), `backfill`
  (`after`, page token `next`, ids of the current page not fetched yet) and afterwards
  `historyId` + `coveredAfter`. Once the import is done, `history.list` takes over (incremental).
- **Older mail on demand:** raise *First sync* later and the missing range
  (`after:<new since> before:<covered>`) is imported the same way in the background, after each
  incremental pass. Lowering it never deletes mail.

### Microsoft (Graph)

One delta query per well-known folder, from the configured window, 50 items per page, cursor per
folder. Raising the window does not fetch older Outlook mail yet (delta links can't widen the range).

## Rate limits are pauses, not errors

| Provider answer | Meaning | What happens |
| -- | -- | -- |
| Gmail 429, 403 `rateLimitExceeded` / `userRateLimitExceeded` / "Quota exceeded for quota metric …", `RESOURCE_EXHAUSTED` | slow down | retried inside the request (Retry-After, else 2 s, 4 s with jitter); then the account pauses |
| Gmail 403 `dailyLimitExceeded` | project's daily quota used up | pauses ≥ 1 h |
| Graph 429 / 503 with Retry-After | throttling | same as above, waits at least Retry-After |
| Gmail 401 (after a token refresh), `invalid_grant` | sign-in revoked / expired | **Reconnect** (`needs_auth`) |
| Gmail 403 `insufficientPermissions` | Gmail permission not granted | **Reconnect** and allow Gmail |
| Gmail 403 `accessNotConfigured` / "API has not been used in project" | Gmail API not enabled in the Cloud project | error with that hint; enable it, then *Sync now* (no reconnect) |
| Gmail 403 `domainPolicy` | Workspace admin blocks the app | error with that hint |

A pause keeps what was fetched, saves the cursor and stores `sync_state.engine.pausedUntil`:
Retry-After if given, otherwise 1 min, doubling per consecutive pause (with jitter) up to 30 min.
The status stays *Importing* / *Synced* and the UI says **"Paused by Gmail for a minute"**; the
worker resumes after the pause. *Sync now* ignores the pause.

Accounts that an older build parked as *Reconnect* because of a quota error (`needs_auth` with a
"Quota exceeded" / rate-limit message) are released automatically by the worker on its next tick.
