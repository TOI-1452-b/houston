# VITA-130 · Mail settings (L3): personal filter, smart boxes with rules, prompt boxes, sorting, sending

Milestone: 9 · Mail
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L3 · Mail settings" (`Overview / Mail / Mail settings`), side nav stays visible (VITA-118).

## Mailboxes

- [ ] List of connected accounts with provider, method (Gmail API, Graph, IMAP + app password, Proton Bridge), status, signature editor; "+ Connect mailbox" with the four connect dialogs

## "Only show mail addressed to me personally" (switch)

- [ ] When on, the inbox, chat view and overview tile only show mail where **To** contains one of my addresses (all accounts + aliases), **not** only CC, **no** mailing list (`List-Id` / `List-Unsubscribe`), **no** no-reply / notification senders. **VIPs are always shown.**
- [ ] Everything else stays reachable in "Everything"; the definition is shown as chips and each part can be switched off

## Smart boxes (rules)

- [ ] Ordered list of boxes; a mail lands in the first box that matches (drag to reorder) or in several if "also show in" is set
- [ ] Rule builder: conditions with IF / AND / OR on Recipient, Sender, Domain, Subject, Body, Header, Has attachment, Account, Age, "I wrote last", VIP list; operators contains / is / matches (wildcards) / is missing / older than
- [ ] Defaults: **Focus** (to me directly, not a list, not no-reply), **Waiting for reply** (I wrote last, no answer for 2+ days), **Newsletters** (List-Unsubscribe), **Receipts** (invoice, receipt, order, known shops)
- [ ] Live preview "matches x mails in the last 30 days" while editing

## Prompt boxes ✦ (AI grouping, off by default)

- [ ] Master switch "Group mail by prompts"
- [ ] Each prompt box: name + a description in my own words ("Anything about M&A deals, due diligence, data rooms, advisors or NDAs"), which accounts it applies to, **Test on last 30 days** (shows matches before saving)
- [ ] Worker classifies new mail with Claude Haiku in batches; sends only sender, subject and the first 500 characters; excluded accounts are never sent; result + one-line reason stored in `box_memberships`
- [ ] Wrong match → "Not this box" on the mail; the correction is used as an example for that box next time
- [ ] Daily cost guard shared with the urgency engine

## Sorting & chat view

- [ ] Default sort (Newest, Oldest unanswered, Importance (AI)), default view (Chat / List)
- [ ] Chat options: merge threads per person, hide quotes and signatures, ✦ summary on long chats, suggested replies, mark read on open

## Sending

- [ ] Reply from the receiving account, undo send 10 s, send later, confirm > 10 recipients

## Acceptance criteria

- [ ] Turning on the personal filter hides CC-only and list mail everywhere, including the overview count
- [ ] A new prompt box shows its 30-day test result within 30 s for 500 mails
- [ ] All settings are also available via MCP (mail tools ticket), credentials are not
