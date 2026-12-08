# VITA-126 · Mail sync engine: one model for all mailboxes, threads, conversations per person, search, outbox

Milestone: 9 · Mail
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center` (`worker/` + service layer). Private project, not VITA. Same pattern as the calendar sync engine: connectors plug in, UI and MCP only talk to the engine.

## Data model

* `mail_accounts`: provider (`gmail`, `microsoft`, `imap`, `proton_bridge`), address(es), encrypted credentials, signature, status, last sync, last error
* `messages`: account, remote id, `Message-ID`, `In-Reply-To`, `References`, thread id, folder/labels, from, to, cc, bcc, date, subject, text body, HTML body (sanitized), flags (seen, flagged, answered), list headers (`List-Unsubscribe`, `List-Id`), attachments (metadata; files in RustFS)
* `threads`: subject-independent grouping by References / provider thread id
* `conversations`: **all threads with the same person** (normalized address + known aliases of that contact), across all mailboxes; basis for the chat view
* `contacts`: address, name, aliases, VIP flag, avatar color
* `box_memberships`: message ↔ smart box / prompt box, with reason
* `outbox`: drafts and sends with retries, scheduled sends, undo window

## Sync

- [ ] Incremental sync per connector (Gmail history id, Graph delta, IMAP `CONDSTORE`/`UIDNEXT` + IDLE where available)
- [ ] First sync: last 90 days (setting), older mail on demand
- [ ] HTML sanitized on ingest (no scripts, remote images blocked until "Load images"), plain-text version stored for search and AI
- [ ] Quote and signature detection per message (for chat view): `quoted_from`, `signature_from` offsets
- [ ] Attachments stored in RustFS under `mail/{accountId}/{messageId}/…`, max size setting
- [ ] Full-text search in Postgres (`tsvector`, German + English), filters `from:`, `to:`, `has:attachment`, `before:`, `after:`, `box:`, `account:`
- [ ] Writes (read/unread, archive, move, delete, send) through the outbox; UI updates at once

## Acceptance criteria

- [ ] 4 accounts with 20 000 messages: inbox opens in < 300 ms, search < 500 ms
- [ ] Reading a mail on the phone (provider app) marks it read in the dashboard within one sync cycle, and the other way round
- [ ] Credentials encrypted and in the secrets denylist (VITA-107)
