# VITA-153 · Connect accounts with one click: "Continue with Google / Microsoft" sign-in instead of keys; guided setup for iCloud and Proton

Milestone: 8 · Calendar
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. Applies to calendars (VITA-120, VITA-121, VITA-122) and mailboxes (VITA-127).

## Goal

Adding a calendar or mailbox works like in any modern app: click **Continue with Google**, sign in at Google, allow access, and land back in the dashboard with the account connected. No pasting of keys or tokens per account.

## What is possible per provider

| Provider | Flow | One click? |
| -- | -- | -- |
| **Google** (Calendar + Gmail) | OAuth 2.0 sign-in and consent | Yes |
| **Microsoft** (Outlook.com, 365: calendar + mail) | OAuth 2.0 via Microsoft identity platform | Yes |
| **Apple iCloud** | Apple offers **no** sign-in flow for calendar or mail access. CalDAV / IMAP need an **app-specific password** | Guided, about 1 minute |
| **Proton** | No API. Calendar via ICS share link, mail via Proton Mail Bridge | Guided |

## The one-time step for a self-hosted app

Google and Microsoft only redirect to apps that are registered with them. Because this is open source and every user runs their own copy, each install registers **its own** app once. This happens one time per install, not per account, and the setup wizard makes it easy:

- [ ] **Settings › Connections › Set up Google sign-in:** step-by-step guide with direct links to the Google Cloud console, the **redirect URI** of this install ready to copy (`https://{domain}/api/connect/google/callback`), the scopes to add, and where to set the consent screen to **External** and **In production** (in "Testing", Google expires access after 7 days). Then paste client ID and secret once. A **Test** button checks the setup
- [ ] Note in the guide: Google shows an "app not verified" screen for personal, unverified apps. That's expected for your own install: click Advanced → continue
- [ ] **Set up Microsoft sign-in:** same guide for an app registration in Microsoft Entra (free): account type "personal and work accounts", redirect URI to copy, API permissions, client secret. The app tracks the secret's expiry date and reminds me 30 days before it runs out
- [ ] Client secrets are stored encrypted and are in the secrets denylist (VITA-107); no env vars needed (VITA-114)

Considered and rejected for v1: a central "connect relay" run by the project. It would make the first step disappear, but every user's tokens would pass through a third party, and Google would require a paid security review for Gmail access.

## Connect flow (after the one-time setup)

- [ ] Buttons **Continue with Google** and **Continue with Microsoft** in Settings › Connections, in the empty state of the Calendar and Mail widgets, and in the "add source" dialogs of the Calendar and Mail pages
- [ ] Click → redirect to Google / Microsoft → sign in → consent screen → back to the dashboard with a success message and the calendars / folders found
- [ ] **One sign-in covers both** calendar and mail of that account. Scopes are requested only for modules that are on the dashboard (VITA-132); adding the Mail widget later asks once for the extra mail permission (incremental consent)
- [ ] Several accounts per provider (private Gmail + work Microsoft, etc.)
- [ ] Standards: authorization code flow with PKCE and `state`, offline access for refresh tokens, tokens encrypted at rest, refresh in the worker
- [ ] If a refresh token stops working (password changed, access removed): account shows **Needs reconnect**, a notification goes out (VITA-117), and **Reconnect** runs the same one-click flow
- [ ] **Disconnect** revokes the token at the provider and deletes the local token; synced data is kept or deleted, my choice

## Guided setup for iCloud and Proton

- [ ] **Connect iCloud:** modal with 3 steps: 1. button opens account.apple.com › Sign-In and Security › App-Specific Passwords, 2. create one called "Command Center", 3. paste it with the Apple ID email. One password is used for calendar (CalDAV) and mail (IMAP / SMTP). Server addresses are filled in automatically; calendars and folders are detected and shown before saving
- [ ] **Connect Proton:** calendar via pasting the ICS share link (read-only, with a short how-to); mail via the Bridge container (VITA-127) with guided steps
- [ ] Both show the same account card as Google / Microsoft afterwards

## Account card (Settings › Connections)

- [ ] Provider logo, account email, what is connected (Calendar ✓, Mail ✓), status (Connected / Syncing / Needs reconnect), last sync, granted permissions, buttons **Reconnect**, **Disconnect**

## MCP

- [ ] `list_connections` (provider, account, status, modules, last sync; never tokens)
- [ ] Connecting can't be done through MCP because it needs a browser sign-in. `get_connect_link(provider)` returns a link to start the flow

## Acceptance criteria

- [ ] With Google sign-in set up, connecting a Gmail account takes one click plus the Google consent screen, no keys
- [ ] Same for an Outlook.com account and for a Microsoft 365 work account (if the work tenant needs admin approval, the app says so clearly)
- [ ] Access keeps working after 7+ days (Google app in production)
- [ ] An iCloud account is connected in under 2 minutes using only the guided steps
- [ ] Disconnect removes access at the provider

## Links

- [Google: OAuth 2.0 for web server apps](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Microsoft identity platform: auth code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)
- [Apple: app-specific passwords](https://support.apple.com/en-us/102654)
