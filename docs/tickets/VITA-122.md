# VITA-122 · Calendar connectors: Apple iCloud (CalDAV, two-way) and Proton (ICS link, read-only)

Milestone: 8 · Calendar
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA. Implements the connector interface from the sync engine ticket.

## Apple iCloud – CalDAV

* Server `caldav.icloud.com`, discovery via `/.well-known/caldav` → principal → calendar home
* Login: Apple ID email + **app-specific password** (never the normal password); stored encrypted
* Sync with `sync-collection` (sync-token) where supported, else ctag + etag comparison; polling every 5 min
* Writes: PUT / DELETE of iCalendar objects with `If-Match` etag; conflict → refetch and retry once
* Connect dialog with ⓘ: [account.apple.com](<http://account.apple.com>) → Sign-In and Security → App-Specific Passwords → generate → paste

## Proton – shared ICS link (read-only)

* Proton Calendar has no API and no CalDAV, so the only way is the **"Share with anyone" link** (needs a paid Proton plan)
* Poll the ICS URL every 15 min with ETag / If-Modified-Since; parse with a robust iCal parser
* Calendar is marked `can_write = false`: shown with a lock and "Read-only"; never offered as target for new events, moves or busy blockers
* Connect dialog with ⓘ: Proton Calendar web → Settings → Calendars → Share with anyone → Create link → **Full view** → copy → paste
* Note in the dialog: the link gives read access to anyone who has it; it's stored encrypted and can be revoked in Proton

## Acceptance criteria

- [ ] iCloud: two-way create / edit / delete; wrong password gives "Use an app-specific password" instead of a generic error
- [ ] Proton: events appear within 15 min; UI never shows edit actions for Proton events
- [ ] Both: recurring events and time zones match the source app
