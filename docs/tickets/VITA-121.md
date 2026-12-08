# VITA-121 · Calendar connector: Microsoft (Graph, two-way, live updates)

Milestone: 8 · Calendar
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. Implements the connector interface from the sync engine ticket.

## How

* Microsoft Graph, delegated permissions `Calendars.ReadWrite`, `offline_access`, `User.Read`
* Works for personal accounts ([Outlook.com](<http://Outlook.com>)) and work/school accounts (Microsoft 365)
* Open source → user registers their **own Entra app** ("Accounts in any organizational directory and personal Microsoft accounts"), enters client ID + secret in the connect dialog (stored encrypted)
* Sync with **delta queries** per calendar; **change notification subscriptions** (webhooks to `/api/calendar/microsoft/notify`) for near-live updates, renewed before they expire; polling every 2 min as fallback
* Writes: create, update, delete; move between calendars = create + delete with the same content
* Teams meeting links read from `onlineMeeting.joinUrl` for the Join button

## Setup guide in the connect dialog (ⓘ)

1. Entra admin center → App registrations → New, account type "any org + personal"
2. Redirect URI `https://<your-domain>/api/calendar/microsoft/callback`
3. Certificates & secrets → new client secret
4. Paste client ID and secret, **Connect Microsoft**
5. Work account blocked? Your IT admin may have to approve the app (shown as a clear message)

## Acceptance criteria

- [ ] A change made in Outlook appears in the dashboard within 30 s (webhook)
- [ ] Subscriptions renew automatically; lost subscription falls back to polling without user action
- [ ] Two-way create / edit / delete works for personal and work accounts
