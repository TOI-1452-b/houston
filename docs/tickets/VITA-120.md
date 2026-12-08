# VITA-120 · Calendar connector: Google (OAuth, two-way)

Milestone: 8 · Calendar
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. Implements the connector interface from the sync engine ticket.

## How

* Google Calendar API v3, OAuth 2.0 with `calendar.events` + `calendar.readonly` (list calendars), offline access
* Open source → each user brings their **own Google Cloud OAuth client** (client ID + secret entered in the connect dialog, stored encrypted)
* Incremental sync with `syncToken`; on `410 Gone` full resync
* Writes: insert, patch, move between Google calendars, delete; preserve `iCalUID`

## Setup guide in the connect dialog (with ⓘ like CallMeBot)

1. Create a Google Cloud project, enable the Calendar API
2. OAuth consent screen: External, **publishing status "In production"** (in "Testing" the refresh token expires after 7 days)
3. Create an OAuth client "Web application", redirect URI `https://<your-domain>/api/calendar/google/callback`
4. Paste client ID and secret, click **Connect Google**, accept the "unverified app" screen once

## Acceptance criteria

- [ ] Connect, pick calendars, see events within 1 minute
- [ ] Create / edit / delete in the dashboard shows up in Google Calendar and the other way round
- [ ] Expired or revoked token → account shows "Reconnect", events stay visible as last known, no data loss
- [ ] README section with screenshots of the 4 steps
