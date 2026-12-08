# VITA-137 · Telegram as a full notification channel: own bot, linked chat, reply buttons (Done · Snooze · Tomorrow)

Milestone: 11 · Reminders
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA. Extends VITA-117, where Telegram was only an optional extra. **Design:** Settings › Notifications (Telegram fields) and the Reminders page.

## Why Telegram

Telegram's Bot API is free and official, and unlike CallMeBot it lets me **answer** a message. That makes it the best channel for reminders: I can mark one done or snooze it from my phone.

## Setup (Settings › Notifications)

- [ ] Field **Telegram bot token** with ⓘ popover (same pattern as CallMeBot): 1. message @BotFather, send `/newbot`. 2. paste the token. 3. press **Link chat** and send `/start` to the bot. Link to the bot tutorial
- [ ] **Link chat:** the app shows a one-time code (`/start 4F7K`); the first chat that sends it gets linked; all other chats are ignored
- [ ] **Send test** button; status chip (linked / not linked)
- [ ] The token is stored encrypted and is in the secrets denylist (VITA-107)

## Sending

- [ ] `sendMessage` with short text, time and a deep link; respects "Short content" from VITA-117
- [ ] **Inline buttons:** Done · Snooze 1 h · Tomorrow 09:00 (for reminders); Done · Open (for tasks)
- [ ] Text replies are understood too: `done`, `snooze 30m`, `tomorrow`, `tomorrow 10:00`

## Receiving replies

- [ ] Webhook `POST /api/telegram/webhook/{secret}` with Telegram's `secret_token` header check; works because the app is public on Coolify. Fallback to long polling in the worker if the webhook can't be set
- [ ] After a button press: the message is edited ("✓ Done 09:03"), the reminder or task is updated, the delivery log gets the entry
- [ ] Nag mode (reminders) stops as soon as there is a reply

## Acceptance criteria

- [ ] Fresh setup in under 2 minutes using only the ⓘ steps
- [ ] Pressing Done in Telegram marks the reminder done on the page within a few seconds
- [ ] Messages from any other chat to the bot are ignored and logged
