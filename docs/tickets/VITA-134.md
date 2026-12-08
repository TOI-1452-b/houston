# VITA-134 · One-way sync to Apple Notes on iPhone via a Shortcut (dashboard → iPhone)

Milestone: 10 · Notes
Status: Canceled
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA.

## Why a Shortcut

Apple Notes has **no public API** and no server-side sync for third-party apps (IMAP sync ended when Notes moved to iCloud sync). Reverse-engineered iCloud clients exist but are fragile and break with Advanced Data Protection, so we don't use them. The supported way to write into Notes on an iPhone is the **Shortcuts app**: it can create notes in a folder and append to notes without asking each time. So the sync is **one-way: dashboard → iPhone**. Android is out of scope.

## How it works

1. In the dashboard, a note gets the tag `#iphone` (or the switch "Sync to iPhone" in the note menu). The Quick note is synced by default.
2. Endpoint `GET /api/notes/apple-export` (auth: a separate, read-only **notes sync token**, rotatable in Settings) returns the notes to sync: id, title, updated at, and the body as **HTML** that Notes understands (headings, bold/italic, lists, checklists as lists with ☐ / ☑, tables as HTML tables, links). Diagrams and sketches are rendered server-side to **PNG** and included as images.
3. A ready-made **iPhone Shortcut "Command Center → Notes"** (download link + QR code on the Notes page and in Settings) does: Get Contents of URL → for each note: Find note with this title in folder "Command Center" → if `updated at` is newer: delete old note, Make Rich Text from HTML → Create Note in folder "Command Center". Notes deleted or untagged in the dashboard are deleted on the iPhone.
4. Triggers: **personal automation "When Notes is opened"** (runs immediately, no confirmation) plus a daily time (e.g. 07:00). This makes the iPhone up to date whenever you look at it.

## Setup card (Notes page + Settings › Notes)

- [ ] Status: last sync time reported by the Shortcut (`POST /api/notes/apple-export/ack`), number of synced notes
- [ ] Steps with ⓘ: 1. Install Shortcut (QR / link), 2. paste the sync token when the Shortcut asks once, 3. create the two automations (screenshots), 4. "Run once now"
- [ ] Clear note: "One-way. Changes made on the iPhone are overwritten at the next sync. Use the dashboard to edit."

## Limits (documented in README)

* Not real-time; synced when Notes is opened or at the set time
* Rich formatting is best effort: tables and checklists may look slightly different in Notes; diagrams and sketches arrive as images
* Locked notes are never synced

## Later (not in this ticket)

* Two-way for checklists via Apple Reminders, if a reliable route exists
* macOS helper (AppleScript) for full two-way on a Mac

## Acceptance criteria

- [ ] With the Shortcut installed, a note tagged `#iphone` appears in Notes › "Command Center" the next time Notes is opened
- [ ] Editing it in the dashboard updates it on the iPhone at the next run; untagging removes it
- [ ] The sync token can only read `#iphone` notes and nothing else; it is in the secrets denylist (VITA-107)
