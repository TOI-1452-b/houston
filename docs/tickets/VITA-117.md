# VITA-117 · Task notifications: choose email or WhatsApp (CallMeBot, free) per notification type

Milestone: 4 · Projects & tasks
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA.

## Goal

The dashboard reminds me about my tasks. For each kind of reminder I choose how it reaches me: **email**, **WhatsApp** on my own number, or **off**. Everything should work without running costs.

## Channels

| Channel | How | Cost |
| -- | -- | -- |
| **Email** (default) | The SMTP setup from the setup wizard (Resend / Gmail / Custom) | Free |
| **WhatsApp – CallMeBot** | Free CallMeBot API: add the bot number to contacts, send "I allow callmebot to send me messages", paste the API key you get back. Messages arrive in your own WhatsApp from the CallMeBot contact. | Free, **personal use only** (fits a single-user self-hosted app) |
| **Telegram** | Own bot via @BotFather, linked chat, reply buttons (details in the Telegram ticket, milestone "11 · Reminders") | Free, official API |

**WhatsApp goes through CallMeBot only.** API call: `GET https://api.callmebot.com/whatsapp.php?phone={phone}&text={urlencoded text}&apikey={apikey}`.

Not supported on purpose:

* Official WhatsApp Cloud API: Meta charges per message, so it does not fit the zero-cost goal
* Unofficial WhatsApp Web libraries (Baileys, whatsapp-web.js): free, but they break WhatsApp's terms and can get the number banned

## Notification types (each with its own channel)

* **Morning digest:** tasks due today + overdue, at a set time (default 07:30, own time zone)
* **Due soon:** X minutes before a task with a time (default 60)
* **Overdue:** once, when a task passes its due time
* **Project at risk:** when a project switches to "at risk"
* **Task added by Claude** (MCP), off by default
* **Urgent news** (score ≥ threshold), off by default; reuses the urgency engine
* **Reminders:** default channel for new reminders; each reminder can override it (see milestone "11 · Reminders")

## Settings (new card "Notifications" on the Settings page)

- [ ] Channel setup: email (uses the SMTP from setup), WhatsApp via CallMeBot (phone number in international format + CallMeBot API key), optional Telegram bot token + chat ID; each with **Send test**
- [ ] **Info icon next to the CallMeBot API key field:** a small round ⓘ button directly right of the input (`aria-label="How to get a CallMeBot API key"`)
  * Hover / focus shows a short popover with the 3 setup steps: 1. Add the CallMeBot WhatsApp number to your contacts (current number is in the guide). 2. Send it "I allow callmebot to send me messages". 3. Paste the API key from its reply here.
  * The popover has a link **"Setup guide & docs"** → [https://www.callmebot.com/blog/free-api-whatsapp-messages/](<https://www.callmebot.com/blog/free-api-whatsapp-messages/>) (opens in a new tab, `rel="noopener noreferrer"`)
  * Below the field, a muted note: "Free for personal use. Messages pass through CallMeBot."
  * Same ⓘ pattern for the Telegram bot token (link to the BotFather docs), so all channel fields look alike
- [ ] Matrix: notification type × channel (Email / WhatsApp / Telegram / Off)
- [ ] Quiet hours (default 22:00–07:00): nothing is sent; due items move to the next digest
- [ ] "Short content" switch: WhatsApp and Telegram only get e.g. "3 tasks due today" + a link, no task titles (privacy, since CallMeBot is a third party)

## Delivery

- [ ] Worker job every minute builds due notifications from tasks and projects; table `notifications` (type, channel, task, scheduled for, sent at, status, error)
- [ ] Never send the same notification twice; several due items within 5 minutes are batched into one message
- [ ] Retry with backoff (3 tries); if WhatsApp or Telegram fails, fall back to email and show the error on the Settings page
- [ ] Email: clean HTML template in the dashboard style with a signed one-time **Mark done** link (expires after 24 h) and an "Open task" link
- [ ] WhatsApp/Telegram: plain text with WhatsApp formatting (`*bold*`) and a deep link to the task
- [ ] Respect CallMeBot rate limits (queue, max a few messages per minute)

## MCP (see VITA-103)

- [ ] `get_notification_settings` / `update_notification_settings`: matrix, quiet hours, lead time, digest time, short content. No secrets (guardrails ticket VITA-107: CallMeBot API key and Telegram token are never returned)
- [ ] `notify_me(text, channel?)`: send me a message right now. Scheduled "remind me" requests create a reminder instead (Reminders MCP tools)
- [ ] `list_notifications`: what was sent and what is scheduled

## Acceptance criteria

- [ ] With only email and CallMeBot set up, all notification types work at zero cost
- [ ] Changing the time zone moves the digest and quiet hours correctly
- [ ] All tokens and keys are stored encrypted and appear in the secrets denylist
- [ ] README explains the CallMeBot activation in 3 steps and links the CallMeBot docs
- [ ] The ⓘ next to the CallMeBot key field opens the 3 steps and the docs link, works with keyboard and on touch
