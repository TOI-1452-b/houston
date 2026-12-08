# VITA-128 · Unified inbox (L2) + overview tile + compose & send

Milestone: 9 · Mail
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Mail · Inbox (list)" and the Mail tile on the overview. Follows the layout & behavior rules (VITA-118): fixed header, three columns that each scroll on their own.

## Overview tile (L1)

- [ ] Big number "unread in Focus", note "only mail to you personally" when the personal filter is on, chip "x waiting on you" (accent), box chips with counts (Waiting, prompt boxes, Newsletters, Receipts), "longest waiting" row (person, last line, time). Whole tile opens Mail in the default view (chat or list).

## Page

- [ ] Header: breadcrumb, search ("from: has:attachment before:" hints), **List / Chat** switch, mail settings, **+ Compose**
- [ ] Left column: **Smart boxes** (Focus, Waiting for reply, prompt boxes ✦, Newsletters, Receipts, Everything) with counts, **Accounts** with color dot and unread count, "+ Connect mailbox", **Folders** (Sent, Drafts, Archive, Spam)
- [ ] Middle column: box title + count, **filter pills** (Unread, To me, Attachments, VIP), **sort** (Newest, Oldest unanswered, Importance (AI), Sender A–Z); rows with unread dot, sender, time, subject, snippet, account dot, tag (To me, CC, ✦ box, Receipt, Notification)
- [ ] Right column: subject, account and box chips, **Open as chat**, Archive, **Make task** (creates a task with link to the mail); ✦ summary for threads with 3+ messages; older messages collapsed to one line; attachments as chips (open from RustFS); remote images blocked with "Load images"
- [ ] Quick reply at the bottom: **Reply as** (defaults to the account the mail came to), ✦ Draft reply, Shorter, Send

## Compose & send

- [ ] Compose panel (side panel, not modal): From (all accounts), To / Cc / Bcc with contact autocomplete, subject, rich text (bold, links, lists), attachments (stored in RustFS), signature per account
- [ ] **Undo send** 10 s, **Send later**, drafts saved every 5 s to the provider's Drafts
- [ ] Warning before sending to > 10 recipients or to external domains from the work account (setting)

## Keyboard

- [ ] J/K next/previous, E archive, R reply, A reply all, F forward, C compose, / search, U toggle unread, G then I/S/D for Inbox/Sent/Drafts

## Acceptance criteria

- [ ] Sent mail appears in the provider's Sent folder and threads correctly in the recipient's client
- [ ] Filters, sort and box selection are kept in the URL (shareable deep links, back button works)
- [ ] 2 000 rows scroll smoothly (virtualized list)
