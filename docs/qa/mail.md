# QA · Mail

Branch `claude/qa-mail-60e0e8`, tested 2026-12-11 on `next dev -p 3222` with DB `houston_qa_mail` (`pnpm db:seed --sample`, plus three extra test mails injected through `applyPull`: an HTML mail with a remote image, `<script>` and `onclick`; an HTML-only mail; a mail with a 190-character subject and a 150-character unbroken URL). Desktop 1440×900, phone 375×812 and 340×740. The app is dark-only, so "dark mode" is the default look. Specs: VITA-126…131, VITA-147, `docs/design/project/Mail*.dc.html`.

Severity: **blocker** (feature unusable / data loss for everyone) · **major** (a main flow is broken or a spec feature is missing) · **minor** (wrong but has a workaround) · **polish** (looks or wording).

## Summary

| Severity | Count | IDs |
| -- | -- | -- |
| blocker | 0 | |
| major | 6 | MAIL-1 … MAIL-6 |
| minor | 10 | MAIL-7 … MAIL-16 |
| polish | 9 | MAIL-17 … MAIL-25 |

## Fix status (branch `claude/mail-qa-fixes-f72ffd`, 11 Dec 2026)

Fixed and re-checked in the browser (DB `houston_mail_fix`, port 3230) unless noted. Logic fixes have tests:
`query.test.ts`, `quotes.test.ts`, `rules.test.ts`, `reply.test.ts`, and the DB test `inbox.integration.test.ts`
(`MAIL_DB_IT=1`, counts / unread / LIKE escaping / Waiting).

| ID | Status | What changed |
| -- | -- | -- |
| MAIL-1 | fixed | `RecipientInput` exposes `commit()`; Send / close turn typed text into chips first. Text that isn't an address is kept, marked and shown inline ("Not an email address: …"); Send stops with a toast. Recipient parsing moved to `parseRecipients` (also fixes names with spaces, `Lena W <l@x>`). |
| MAIL-2 | fixed | × and Esc save a dirty draft before closing ("Draft saved"); leaving the page with unsaved text asks first. |
| MAIL-3 | fixed | Undo restores the full snapshot (To/Cc/Bcc, rich text, attachments, send-later time) and saves it as a draft again right away. "Continue editing" on a draft now also keeps Bcc, formatting and attachments. |
| MAIL-4 | fixed | Each prefill is a compose session: the editor remounts (`key`) and its ref callback writes the body, so reply-all / forward / undo / prefill-while-open never come up empty. Forward carries the stored attachments. |
| MAIL-5 | fixed | Thread "More" menu: Reply all, Forward, Flag, Move to Spam / Not spam, Delete / Restore. `#` and Delete keys delete. New Trash folder (sidebar + phone picker); a thread whose messages are all trashed opens from Trash. Moves are folder-aware (`moveThreadMessages`): Sent copies never land in the inbox, leaving Trash puts my own mail back in Sent. Every move has Undo. |
| MAIL-6 | fixed | All counts are distinct threads: box unread, Everything, accounts, drafts, `mailBriefing`. Tooltips say "Unread threads". U decision: see MAIL-27. |
| MAIL-7 | fixed | Inbox keys do nothing while `aside[aria-label="Compose"]` is open. |
| MAIL-8 | fixed | Plain-text bodies wrap (`break-words [overflow-wrap:anywhere]`). |
| MAIL-9 | fixed | `boxCounts()` returns `total` threads per box; only boxes with 0 threads go under "Show empty". |
| MAIL-10 | fixed | The header field follows `?q=` (cleared when you leave the search) and has a clear (×) button on desktop. |
| MAIL-11 | fixed | List rows never take focus (`onMouseDown` preventDefault), so no stale ring after J/K. |
| MAIL-12 | fixed | × removes the chip at once; messages that arrive while the thread is open are expanded; the "similar mail" sentence only for prompt boxes. |
| MAIL-13 | fixed | Reply all and Forward in the thread's More menu (works on phones too). |
| MAIL-14 | fixed | Drafts are no longer `pending` (and old pending drafts don't show "Sending…"). Archive is hidden in Sent/Drafts, becomes "Move to Inbox" in Archive/Spam/Trash; E in Sent says "Nothing to archive here."; Archive that moved nothing doesn't remove the row. |
| MAIL-15 | fixed | Toast "Task created" / "This thread already has a task" with **Open** (`/projects?task=…`); an open task for the same thread is reused (MCP `make_task_from_mail` too, returns `existing`). |
| MAIL-16 | fixed | Below `lg` the sort is a 34 px icon over a native select, so the box picker gets the width ("Everything (7)" fits at 340 px). The picker has Boxes / Accounts / Folders groups. |
| MAIL-17 | fixed | Collapsed line cuts at `quotedFrom`. |
| MAIL-18 | fixed | Folder-specific empty text ("No drafts.", "Nothing archived.", "Trash is empty.", …); the list's second "No mail here." only shows on phones. |
| MAIL-19 | fixed | Folders show "N threads" and "Latest", no unread headline. |
| MAIL-20 | fixed | Search shows "N results" / "Top results" / "No mail matches this search." |
| MAIL-21 | fixed | Trailing dots are stripped before joining message and hint. Not re-run in the UI (needs a failing IMAP connect); the change is one line in `run()`. |
| MAIL-22 | fixed | AND/OR select 68 px. Yes/no conditions read as one phrase: "Sender is VIP", "No attachment", "I wrote last". |
| MAIL-23 | fixed | Subject `line-clamp-3` with the full subject in `title`. |
| MAIL-24 | fixed | Chat header "Open as mail" is an icon below `sm` (name: "Lena Webe…" at 340 px, full at 375 px). Compose footer stays one row with Send right-aligned; "Send later" label hidden on phones. |
| MAIL-25 | fixed | Blocked remote images are `display:none` until "Load images". Hard-coded `#C9C6BE`, `#2E2E2B`, `#2A2A28`, `#262624`, `#34342F` and the accent/ok tints replaced with tokens; 3 one-off colours remain (toast error background, text on the light chat bubble). |
| MAIL-26 | fixed | Summary / "where you stand" budget 1500 tokens; an answer stopped at `max_tokens` is an error and never cached. Cached summaries that end mid-sentence are ignored (UI asks for a new one, MCP returns `null`). Not re-run with a real key here. |
| MAIL-27 | fixed | U / Mark unread flags only the newest incoming message of the thread (`markThreadsUnread`); Mark read still marks all. |
| MAIL-28 | fixed | Receipts default: receipt word in the subject AND (shop domain OR no-reply / billing sender). Untouched default boxes upgrade automatically (`upgradedDefaultRules`); edited boxes are left alone. The worker's `mail-boxes` job re-sorts the last 30 days; older memberships stay until then. |
| MAIL-29 | partly fixed | Sidebar and list count a Waiting thread only while my message is still the newest in it and went to someone other than me, so stale memberships and mail to myself (verification / test mail) drop out. Skipped: a header marker on the app's own system mail (that sender is `src/server/auth/mail.ts`, auth owns it), and filtering short replies like "kommt durch" (product decision). The settings figure is "matches in the last 30 days", a different measure, left as is. |
| MAIL-30 | fixed | Focus default adds "Sender is not my addresses" (also upgrades untouched Focus boxes). |
| MAIL-31 | skipped | Not shown to be an app bug. Please check the vita-gesundheit inbox/junk for "Houston QA 1: compose test"; if it's in Outlook but not in Houston, Graph sync needs a look. |
| MAIL-32 | fixed | `likeEsc` (now in `query.ts`) used in `listConversations`, `findConversations`, `searchContacts`. Mail search with text that has no letters/digits matches subject/snippet literally instead of matching everything; ⌘K returns no mail/people results for such text. Note: ⌘K still returns events and notes for `%%`; those providers belong to other modules. |

## Findings

### MAIL-1 · major · A recipient typed in To is ignored when you click Send right away
- **Steps:** Compose (C) → fill Subject and body → type `qa-test@example.com` in **To** (no Enter, no comma) → click **Send**.
- **Expected:** the typed address is the recipient and the mail is queued.
- **Actual:** toast "Add a recipient first." The chip appears a moment later, so you have to click Send again. If Cc already had someone, the mail would go out **without** the typed To address.
- **Where:** `src/components/mail/RecipientInput.tsx:96` commits the text on blur after `setTimeout(…, 150)`; `ComposePanel.tsx:127` `send()` reads `to` state before that.
- **Fix:** let `RecipientInput` expose a `commit()` (or `forwardRef` handle) and have `send()` / `saveDraft` flush pending text from all three fields first; or commit synchronously on blur and read the result. Also show an inline error for text that isn't a valid address. **S** (~30 lines).

### MAIL-2 · major · Closing compose loses everything typed in the last 5 s
- **Steps:** Compose → To, Subject → wait 6 s ("Draft saved") → type a body → press Esc (or ×) within 5 s → open Drafts.
- **Expected:** the draft has the body (or closing asks / saves first).
- **Actual:** the draft has only To and Subject; the body is gone. A message typed and closed within 5 s is lost entirely.
- **Where:** `src/components/mail/ComposePanel.tsx:99-114` (interval only), close paths at `:119`, `:197`.
- **Fix:** on close, if `dirty`, call `saveDraftMail(input())` once before `setOpen(false)` (and on `beforeunload`). **S**.

### MAIL-3 · major · Undo send on a saved draft deletes the draft for good
- **Steps:** Drafts → open a draft → **Continue editing** → Send → **Undo** → close compose → Drafts.
- **Expected:** the draft is back in Drafts (Gmail behaviour).
- **Actual:** Drafts is empty. `queueSend` discards the draft at queue time (`src/server/mail/compose.ts:154`), and Undo restores the editor without `draftId` (`ComposePanel.tsx:134-143`), and resets `dirty`, so nothing is saved again. Undo also drops **Bcc, attachments, rich-text formatting and the send-later time** (only `to/cc/subject/text/replyTo` are restored).
- **Fix:** discard the draft only when the outbox row is actually sent (worker), or have `undoSend` recreate it; restore the full `ComposeInput` snapshot (bcc, html, uploads, draftId, sendAt) on undo and mark it dirty. **M**.

### MAIL-4 · major · Reply-all / forward / undo sometimes open with an empty body
- **Steps:** open a thread → press **A** or **F** (first time after page load), or open compose while it is already open with new prefill.
- **Expected:** the quoted text ("On …, Lena Weber wrote: > …") or the forwarded message is in the editor.
- **Actual:** intermittent: on first open both A and F showed an empty editor (screenshots), on a second try the text was there; dispatching a prefill while the panel is already open reliably leaves it empty. Forward also never carries the original **attachments** (Index_v2.xlsx is not attached).
- **Where:** `src/components/mail/ComposePanel.tsx:65` sets `editor.current.innerText` in `requestAnimationFrame`, racing the React commit that mounts/updates the panel.
- **Fix:** keep the prefill text in state and write it in a `useLayoutEffect` keyed on a compose session id (or remount the editor with `key={sessionId}` and set `innerText` in a ref callback). Forward: copy attachment keys into `uploads`. **S–M**.

### MAIL-5 · major · No Delete, Move, Not-spam or Restore in the UI; trashed mail is invisible
- **Steps:** open any thread; open Spam ("You have won …") or Archive.
- **Expected (task scope "archive/delete/move", VITA-128 folders):** delete, move to Inbox/Spam, "Not spam", restore from Archive.
- **Actual:** the thread toolbar only has Open as chat / Archive / Make task / Mark unread. There is no way to delete, un-archive or rescue spam. MCP `delete_mail` moves mail to `trash`, but the folder list has no **Trash**, so it disappears (only reachable by typing `?folder=trash`). Server actions `moveThreads`/`flagMessage` exist but nothing calls them.
- **Where:** `src/components/mail/ThreadView.tsx:157-196`, `MailInbox.tsx:37-42` (FOLDERS), `src/app/(app)/mail/actions.ts` (`moveThreads`, `flagMessage` unused).
- **Fix:** add a "More" menu (Delete → trash, Move to Inbox / Spam, Not spam in Spam, Flag), keys `#`/Del for delete, and a Trash folder. Archive in Archive/Sent should become "Move to Inbox". **M**.

### MAIL-6 · major · Box counts are unread *messages*, the UI calls them unread *threads*
- **Steps:** open a 4-message thread → press **U** (mark unread) → look at the sidebar and reading pane.
- **Expected:** Focus goes up by 1; pane says "N unread threads" with N = bold rows.
- **Actual:** Focus jumped 2 → 5, Everything 8 → 11; the pane said "5 unread threads" while 3 rows were unread. Same numbers feed the overview tile ("x unread in Focus") and the voice briefing. "Everything" has tooltip "Threads" but shows unread messages.
- **Where:** `src/server/mail/list.ts:253` and `:264`, `:267` (`count(*)` over messages); `MailInbox.tsx:278`, `:459`.
- **Fix:** `count(distinct m.thread_id)` in all three queries (and in `mailBriefing`, `stats.ts:86`). Also decide whether U marks the whole thread or only the latest message (currently all messages flip, `MailInbox.tsx:161`). **S**.

### MAIL-7 · minor · Inbox shortcuts fire while the compose panel is open
- **Steps:** open a thread → C → click an empty area of the compose panel (e.g. the signature) → press **U** (or E, J, K).
- **Actual:** "Marked unread" toast; the thread behind is changed (E would archive it).
- **Where:** `MailInbox.tsx:174` — `document.querySelector('[aria-label="Compose"]')` finds the phone **Compose button** first, not the `<aside aria-label="Compose">`; and clicks on non-focusable parts leave `document.body` as target anyway.
- **Fix:** ignore all inbox keys while the compose panel is open (export an `isComposeOpen()` or check `document.querySelector('aside[aria-label="Compose"]')`). **XS**.

### MAIL-8 · minor · Long unbroken text overflows the reading pane
- **Steps:** open "This is an extremely long subject …" (plain text with a 150-char URL).
- **Actual:** the body `<p>` is 1038 px wide in a 526 px column; the message area scrolls sideways.
- **Where:** `ThreadView.tsx:371` (`whitespace-pre-wrap` without `break-words`).
- **Fix:** add `break-words [overflow-wrap:anywhere]`. **XS**. (Chat bubbles already break correctly.)

### MAIL-9 · minor · Boxes with only read mail are hidden as "empty" and jump in and out
- **Steps:** open the only unread thread in "Deal-related".
- **Actual:** Deal-related disappears from the sidebar into "Show empty (2)" although it has 2 threads; mark it unread and it comes back. The list jumps.
- **Where:** `MailInbox.tsx:257-259` uses the unread count as "empty".
- **Fix:** return a total thread count per box from `boxCounts()` and hide only boxes with 0 threads. **S**.

### MAIL-10 · minor · Header search keeps the old query after leaving the search
- **Steps:** search "data room" → click Focus in the sidebar.
- **Actual:** URL is `/mail?box=focus` but the search field still shows "data room".
- **Where:** `MailHeaderActions.tsx:45-46` initialises state from the URL once.
- **Fix:** sync `q` when `params.get("q")` changes (`key={current}` on the form, or derive). Also add a clear (×) button on desktop. **XS**.

### MAIL-11 · minor · Stale focus ring on the list after J/K
- **Steps:** click a row → press J twice.
- **Actual:** the orange focus outline stays on the clicked row while another row is selected; two rows look highlighted.
- **Where:** `MailInbox.tsx:188-197` moves selection but not focus; rows are `tabIndex={-1}` and get focus on click.
- **Fix:** move focus with the selection (`row.focus({preventScroll:true})`) or don't let rows take focus (`onMouseDown preventDefault`). **XS**. (Possibly related to the "doubled focus ring" fix in another session.)

### MAIL-12 · minor · Thread view keeps removed box chips and our own new reply collapsed
- **Steps:** click × on "Deal-related" in the thread header.
- **Actual:** toast confirms, the list row loses the tag, but the chip stays until the thread is reopened. A just-sent reply shows only as a collapsed one-liner. The toast says "Similar mail will be sorted out too", also for rule boxes like Focus where that is not true.
- **Where:** `ThreadView.tsx:207-231` (no local removal), `:61-63` (expanded set only at mount).
- **Fix:** remove the chip locally on success; expand messages added after mount; only offer "Not this box" (or the learning sentence) for prompt boxes. **S**.

### MAIL-13 · minor · No Reply / Reply all / Forward buttons (keyboard only)
- **Actual:** A and F only exist as keys; on the phone there is no way to reply-all or forward. The quick reply always replies to the sender only.
- **Fix:** add Reply all / Forward to the toolbar or a "More" menu (see MAIL-5). **S**.

### MAIL-14 · minor · Drafts show "Sending…" and archive acts on non-inbox mail
- Drafts carry `pending: true` (`compose.ts:124`, called for drafts at `:196`), so a draft shows both "Sending…" and "Draft" tags (`ThreadView.tsx:358`). Fix: pass `pending` only for sends. **XS**.
- E / Archive in Sent or Archive moves nothing (`actions.ts:81` limits to inbox) but still says "Archived" and removes the row. Fix: hide Archive outside Inbox or return the count and toast "Nothing to archive". **XS**.

### MAIL-15 · minor · Make task gives no link and creates duplicates
- **Actual:** "Task created" toast without a way to open the task; clicking again creates a second identical task.
- **Where:** `ThreadView.tsx:138-142`, `src/server/mail/actions.ts:94-113`.
- **Fix:** toast with an "Open" action to the task, and reuse an existing task with the same `linkedMailId`. **S**.

### MAIL-16 · minor · Phone: box picker truncates, accounts unreachable
- At 340 px the Box select is 126 px for an 87 px label + padding + chevron; "Everything (12)" or 320 px widths cut it ("Everything (&" seen before). The Sort select is `shrink-0 max-w-[150px]` and wins the space (`MailInbox.tsx:245`).
- The phone picker lists boxes and folders but not accounts, so per-account views are desktop-only.
- **Fix:** let Sort shrink (or show a sort icon below `sm`), drop the count from the option label on narrow screens, add an "Accounts" optgroup. **S**.

### MAIL-17 · polish · Collapsed messages show quoted text
"You · Sure, which folders? Am Montag schrieb Lena Weber: > the two …" — `firstLine` (`ThreadView.tsx:332-335`) should cut at `quotedFrom`. **XS**.

### MAIL-18 · polish · Empty states say "New mail shows up here" in Drafts, Sent, Archive
`MailInbox.tsx:594`; the list also shows a second "No mail here." Use folder-specific text ("No drafts", "Nothing archived"). **XS**.

### MAIL-19 · polish · Sent folder reading pane says "2 unread threads" / "Start with"
Unread counts of incoming replies leak into Sent. Hide the unread headline outside inbox boxes. **XS**.

### MAIL-20 · polish · Search results pane says "2 threads in this box"
Wording for search: "2 results". `MailInbox.tsx:612-613`. **XS**.

### MAIL-21 · polish · Connect error has a double period
"Can't connect to 127.0.0.1.. Check the host…" — `src/app/(app)/mail/actions.ts:35` joins `${e.message}. ${e.hint}` and the message already ends with ".". **XS**.

### MAIL-22 · polish · Rule builder AND/OR select shows "AN"
`src/components/mail/settings/Boxes.tsx:213` `w-[58px]` is too narrow with padding + chevron. Use `w-[68px]`. Rule text also reads "Sender is VIP is true". **XS**.

### MAIL-23 · polish · Long subjects take 7 lines of the reading pane
`ThreadView.tsx:154` has no clamp; with a 190-char subject the header pushes the messages down by ~200 px. `line-clamp-3` + full title in `title`. **XS**.

### MAIL-24 · polish · Phone: chat header name cut to "Jonas…", compose Send wraps left
`ChatView.tsx` header: "Open as mail" leaves ~50 px for the name; use an icon button below `sm`. Compose footer wraps Send onto its own line at the left (`ComposePanel.tsx:307`); keep Send right-aligned (`ml-auto` on the button, hide "Send later" label on phones). **XS**.

### MAIL-25 · polish · Blocked remote image reserves its full size; hard-coded colours
The blocked 600×300 tracker leaves a big empty box until "Load images". Consider `img:not([src^="data:"]){display:none}` until loaded. 28 hard-coded hex colours in `src/components/mail/*` (`#C9C6BE`, `#2A2A28`, …) instead of the tokens in `globals.css`. **S**.

## What works
- Three-column inbox, box/folder/account switching, URL state (box, filters, sort, thread) and back button; virtualised list.
- Filter pills, sort, search operators (`from:`, `has:attachment`, quotes, odd characters like `%'\`), ⌘K people + mail results deep-link into the thread.
- Opening marks read; **U** toggles read/unread with a toast; J/K/E/R/A/F/C, `/` and G-then-I/S/D.
- Quick reply with ⌘↵, undo send (10 s) restores the text; compose side panel with From, Cc/Bcc, autocomplete, rich text toolbar, attachments button, send later, signature preview; drafts autosave every 5 s; Continue editing.
- Thread view: collapsed history, quoted text toggle, attachment chips download from RustFS with the right content type; HTML mail in a sandboxed iframe (scripts and event handlers stripped, CSP blocks remote images until "Load images", links open in a new tab).
- Chat view: one chat per person across accounts (Jonas merged from Proton + Gmail), group chat, day and thread dividers, quote/signature hiding, Waiting-on-you chip, People only / Unread / Waiting on me filters, pin, mark read on open, Open as mail.
- Settings: mailboxes list with sample note, connect dialogs (Google, Microsoft, Gmail/iCloud/Proton/Other), IMAP form validation and a readable connection error, personal filter chips, smart box rule editor with live "matches N mails" preview, prompt boxes with API-key hint, sorting/chat/sending/sync options.
- Overview tile (unread in Focus, unanswered badge, other boxes, waiting longest) and MCP tools (`get_mail_stats`, `list_mail`, `get_thread`, `send_mail` preview without `confirm`, `list_boxes`, `get_mail_settings`, `list_conversations`; no secrets in output).
- No console errors from the app in normal use (the only error is the CSP blocking the test tracker image, which is intended).

## Not tested / could not test
- Real Gmail API, Microsoft Graph, iCloud, Proton Bridge or any IMAP/SMTP server (no test accounts; the real ones belong to the user). Sample mailboxes don't sync. Not tested: sync, IDLE/push, OAuth connect flow end to end, sent-copy threading in the recipient's client, provider Drafts sync.
- The worker was not run (it would try to send the queued test mails through the fake sample accounts), so actual sending, send-later delivery, outbox failure handling and the `mail-*` jobs are untested. Two test mails stay `pending` in the outbox of `houston_qa_mail`.
- ✦ features (summary, draft reply, shorter, suggested replies, "Where you stand", prompt-box classification and "Test on last 30 days") need an Anthropic key; only the "needs a key" states were checked.
- 2 000-row scrolling (would need `MAIL_SEED_BULK`), attachment upload in compose (native file picker), merge/split contacts (no merge candidates in sample data), drag-reorder of smart boxes.

## Re-test on the real instance (localhost:3200, main c904f18, 11 Dec 2026)

Two real accounts (Gmail API, Microsoft Graph), ~1,100 threads in Focus, Anthropic key set. Only test mail was sent, only to lennard.tappe@vita-gesundheit.com. Read/unread changes on real mail were set back.

### New findings

### MAIL-26 · major · ✦ Summary is cut off mid-sentence and cached that way
- Steps: open "VITA PMI Catch-up" (15 messages).
- Expected: a complete 2–3 sentence summary.
- Actual: ends with "…remaining Taylor Wessing items" (open bracket, no full stop). It is stored in `mail_threads.summary` and shown again on every open until a new mail arrives; MCP `get_thread` returns the same cut text.
- Where: `src/server/mail/ai.ts:110-114` calls `write(…, 400)`; `write()` (`:59-73`) ignores `stop_reason === "max_tokens"`. With `effort: "low"` the thinking counts against the 400-token budget.
- Fix: raise the limit to ~1500 and, on `max_tokens`, don't cache (or retry once). Same check for the conversation summary (`:131`). Size S.

### MAIL-27 · major · U on an open thread marks every message unread
- Steps: open a 15-message thread with 2 unread, press U.
- Expected: the thread is unread again (only the newest/previously unread message).
- Actual: all 15 messages become unread; Focus went 188 → 195 and the provider gets 15 flag changes. I set the 13 old ones back to read via MCP.
- Where: `src/components/mail/MailInbox.tsx:158` → `setThreadsSeen` (`src/app/(app)/mail/actions.ts:41`) resolves all message ids of the thread.
- Fix: for `seen=false` only flag the newest message of the thread. Size S.

### MAIL-28 · minor · Receipts box catches marketing and family mail
- Actual: Receipts shows Uber "Ihr nächster großer Moment wartet", Amazon "Neue Angebote von einem Autor…", Atlassian subscription notice, "AW: Abrechnungen Forderungskauf" from a family member. Cause: sender-domain rule (`uber.com`, `amazon.*`) matches any mail from those senders, and `*order*`/`*rechnung*` match in any subject.
- Fix: sender domains only together with a subject keyword (AND), or score instead of OR. Size S (seed default in `src/server/mail/` box defaults).

### MAIL-29 · minor · Waiting for reply contains the app's own system mail, and the count disagrees with settings
- Actual: sidebar shows 230, Settings › Smart boxes shows 21 for the same box. The list includes "Verify your Command Center email" and "Command Center test email" (sent by Houston itself through Gmail) and one-line replies like "kommt durch".
- Where: `src/server/mail/list.ts:254,281` (waiting count = all memberships); the settings preview counts differently.
- Fix: one count source; exclude mails the app sent itself (header marker) from Waiting. Size S.

### MAIL-30 · minor · Own sent mail is tagged "Focus"
- Steps: send a new mail from compose; open it in Sent.
- Actual: thread shows the "Focus" box chip and appears in Focus; Focus should be incoming mail for me.
- Fix: Focus rule excludes threads where I wrote last with no reply yet. Size S.

### MAIL-31 · minor · Sent test mail not visible in the receiving Outlook account after 5+ minutes
- Steps: compose from Gmail to lennard.tappe@vita-gesundheit.com, send (sent at 17:07:41 UTC). Gmail copy is in Sent with bold formatting kept.
- Actual: the Outlook account (synced "1 min ago") never showed it during the test. Could be delivery delay or Microsoft junk filtering, not necessarily the app. **Please check the vita-gesundheit inbox/junk for "Houston QA 1: compose test".** If it is in the Outlook inbox but not in Houston, Graph sync misses new mail.

### Session note (not mail): logged out mid-test
The session returned `null` from `/api/auth/get-session` about 10 minutes after sign-in although sessions last 30 days (`src/server/auth/auth.ts:98`). Cause not found; worth a look by whoever owns auth.

### Re-checked from the first round, on real data
- Confirmed again: MAIL-6 (counts are unread *messages*: "188 unread threads"), MAIL-5 (no delete/move in the toolbar), MAIL-21 (Archive/Make task only, no reply-all/forward buttons).
- Not repeated with real recipients: MAIL-1…4 (compose edge cases) to avoid extra mail; they don't depend on the data.

### Works on real data
- Inbox with 1,100+ threads, smooth; search 20–270 ms over ~5,000 mails (`rechnung` 432, `from:nicole` 15, `has:attachment before:` 394).
- Thread opens in ~250 ms; German mail, Outlook quotes and signatures collapse well.
- ✦ Draft reply (~3 s): correct German, right tone, signed "VG Lennard", right From account. ✦ Shorter (~2.5 s) keeps language and meaning.
- Chat view: "Where you stand" is complete and useful; suggested short replies are relevant; "Waiting on you for 30 h" chip correct.
- Compose: From picker with both accounts, ⌘B bold, ⌘↵ send, undo toast, sent copy appears in Sent immediately.
- Settings: both mailboxes "Synced", rule summaries readable, no secrets shown.

### MAIL-32 · minor · ⌘K mail/people search doesn't escape LIKE wildcards (reported by shell QA, SHELL-8)
- Steps: ⌘K, type `%%`.
- Expected: no people matched (nobody's name contains "%").
- Actual: every person is returned. Typing `''` or `\\` returns 10 mail rows. I haven't re-checked these mail rows myself; they look like they come through the full-text search path.
- Where: `src/server/mail/conversations.ts:60`, `:185`, `:254` build `%${q}%` without escaping; `src/server/mail/list.ts:59` already has `likeEsc`. Full-text search path: `list.ts:65-73`.
- Fix: export `likeEsc` and use it in the three places; return nothing when the query has no letters or digits. Size S.
