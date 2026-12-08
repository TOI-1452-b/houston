# VITA-136 · Reminders: overview widget + Reminders page with date, time, repeat, alerts and channel per reminder

Milestone: 11 · Reminders
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Reminders" and the "Reminders" tile on the overview. Follows the layout & behavior rules (VITA-118) and the widget rule (VITA-132: Reminders is only active while its widget is on the dashboard). Uses the channels from VITA-117 (Mail, WhatsApp via CallMeBot, Telegram).

## Goal

Personal reminders that are independent of tasks: "Call the notary at 16:00", "Send the weekly report every Monday at 9", "Mum's birthday, 3 days before". For each reminder I set when, how often and through which channel it reaches me.

## Widget on the overview

- [ ] Sizes **S** (default in the seed: number due today, "x overdue" chip, next 2 reminders with time and channel), **M** (+ next 5 and a quick-add field), **L** (today as a small timeline)
- [ ] Whole tile opens the Reminders page (drill-down)

## Reminders page

- [ ] Header: breadcrumb and a **quick-add field** that understands natural language ("remind me every Monday at 9 to send the weekly report"). The parsed result shows as a chip ("Mon 09:00 · weekly") before saving. Parsing is local first (chrono-node + rrule); the Anthropic API is used only if the text is unclear
- [ ] KPI row: overdue, due today, scheduled, delivery rate over 30 days
- [ ] Left: list grouped **Overdue / Today / Upcoming / Done**, filter pills (All, Today, Recurring, WhatsApp, Telegram, Mail); each row shows title, next time, repeat rule, linked item and channels
- [ ] Right: detail panel for the selected reminder (sections below); fixed header, own scroll area

## Reminder settings (detail panel)

- [ ] **When:** date, time, time zone (default from Settings)
- [ ] **Repeat:** Never, Daily, Weekdays, Weekly (choose days), Monthly (day of month or "2nd Tuesday"), Yearly, Custom ("every N days/weeks/months", or an interval within a time window, e.g. "every 2 h between 09:00 and 19:00")
- [ ] **Ends:** never, on a date, after N times
- [ ] Preview line with the next 3 occurrences
- [ ] **Channels:** WhatsApp, Telegram, Mail as switches (several allowed). The default per new reminder comes from Settings › Notifications (row "Reminders")
- [ ] **Alerts:** at time, plus advance alerts (10 min, 1 h, 1 day, custom); several allowed
- [ ] **If I don't react:** repeat every X min, max N times (only for channels with a reply, see Telegram ticket)
- [ ] **Quiet hours:** reminders that fall into quiet hours are held until the end of quiet hours, unless the reminder is marked "always send"
- [ ] **Details:** message text, link to a task, note, calendar event or mail (chip, click opens it)
- [ ] Actions: Done, Snooze (10 min, 1 h, tomorrow 09:00, custom), Pause, Duplicate, Delete
- [ ] **Delivery log** (collapsed by default): every send with channel, status, retries and the action taken ("marked Done from Telegram")
- [ ] Every reminder shows created / updated time and by whom ("by Claude · MCP")

## Data and scheduling

- [ ] Table `reminders` (title, message, start at, time zone, `rrule`, ends, channels, alerts, nag settings, quiet-hours override, linked item, status, paused, created / updated at+by) and `reminder_deliveries`
- [ ] Repeat rules are stored as RFC 5545 `RRULE`, so they match calendar logic and survive time zone and daylight saving changes
- [ ] Worker (same as VITA-117) computes the next occurrence and enqueues sends; never sends twice; retry with backoff; if a channel fails, fall back to mail and log it
- [ ] Reminders sent within the same minute to the same channel are batched into one message

## Acceptance criteria

- [ ] "Every Monday at 09:00, 10 min before" arrives at 08:50 and 09:00 Berlin time, also across the daylight saving change
- [ ] Done / Snooze from the page, the mail link or Telegram updates the reminder everywhere
- [ ] Turning a channel off in Settings shows a warning on reminders that only use that channel
- [ ] Removing the widget stops all reminder sends (VITA-132); reminders stay and resume when the widget is added back
