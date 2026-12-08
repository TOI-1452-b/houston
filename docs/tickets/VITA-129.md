# VITA-129 · Mail "Chat" view: every conversation with a person as one chat

Milestone: 9 · Mail
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Mail · Chat view".

## Goal

No more scrolling through endless quoted mail threads. All mail with one person reads like a messenger chat: short bubbles, newest at the bottom, one place to reply. Underneath it is still normal email: replies are sent as real mails in the right thread and from the right account.

## Conversation list (left)

- [ ] One row per **person** (not per thread): avatar with account dot, name, last line, time, unread count
- [ ] Threads with the same person are merged across subjects and mailboxes (based on `conversations` in the engine); groups and mailing lists become their own "group chat" with participant avatars
- [ ] Pills: **People only** (hides newsletters, notifications, no-reply), Unread, **Waiting on me** (they wrote last); search people and chats
- [ ] Sorted by last activity; pinned chats on top

## Chat (right)

- [ ] Header: person, address(es), "x threads · accounts", chip **"Waiting on you · 2 h"** if they wrote last, "Open as mail" (jumps to the list view with that thread)
- [ ] ✦ **"Where you stand"** summary pinned at the top for chats with 5+ messages: what was agreed, what is open, what you promised (updates when new mail arrives; needs the Anthropic key, else hidden)
- [ ] Bubbles: theirs left (dark), yours right (light); only the **new text** of each mail, quotes and signatures hidden ("quoted text hidden", click to expand); long mails cut after 12 lines with "Show full mail"
- [ ] Small dividers for days and for **thread changes** ("Thread · Meeting Thursday")
- [ ] Attachments as chips under the bubble; meta line with time and account
- [ ] Composer: **Reply in** (thread picker, default = latest thread; "New topic…" starts a new subject), **from** (account), ✦ suggested short replies, ✦ "Draft a full reply", Send (Enter = new line, ⌘↵ = send)
- [ ] Sending from the chat creates a normal email with correct `In-Reply-To` / `References`, signature added according to settings

## Acceptance criteria

- [ ] A person who wrote from two addresses (work + private) appears as one chat after merging contacts (merge / split in the chat header menu)
- [ ] Replying in the chat shows up correctly threaded in Gmail / Outlook / Apple Mail of the recipient
- [ ] Opening the chat marks its mails read (setting)
- [ ] Chat view can be the default view for Mail (setting); the overview Mail tile opens it
