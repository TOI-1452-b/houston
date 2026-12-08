# VITA-138 · MCP tools: Reminders – create, repeat, snooze and choose channels from Claude

Milestone: 11 · Reminders
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Sub-issue of the MCP server. Only listed while the Reminders widget is on the dashboard (VITA-132).

## Examples from Claude Desktop

* "Remind me on Telegram at 16:00 to call the notary"
* "Every Monday at 9, remind me via WhatsApp to send the weekly report, 10 minutes before too"
* "What reminders do I have tomorrow?"
* "Snooze the notary reminder to tomorrow morning"

## Tools

| Tool | Does |
| -- | -- |
| `list_reminders` | Filter by date range, status (overdue, today, upcoming, done), channel, recurring |
| `get_reminder` | All settings, next 3 occurrences, last deliveries |
| `create_reminder` | Title, message, `at` (ISO or natural language), time zone, `repeat` (RRULE or plain text: "weekly on Mon", "every 2 h 09–19"), `ends`, `channels`, `alerts`, nag, link to task / note / event / mail. Returns the parsed time so Claude can confirm it |
| `update_reminder` | Change any field |
| `complete_reminder` / `snooze_reminder` | Snooze by duration or to a time |
| `pause_reminder` / `resume_reminder` |  |
| `delete_reminder` | Needs `confirm: true` |
| `send_test_reminder` | Sends one test message on a channel |

## Rules

- [ ] Replaces `notify_me` from VITA-117: a "remind me" request creates a reminder, so it shows up on the page and in the log
- [ ] Channels that are not set up are refused with a clear message ("Telegram is not linked yet, see Settings › Notifications")
- [ ] Every write shows "by Claude · MCP" in the reminder; deep link in every response (`/reminders/{id}`)
- [ ] No channel secrets are ever returned (VITA-107)

## Acceptance criteria

- [ ] "Every weekday at 08:00 via Telegram" creates a reminder with the correct RRULE, visible on the page
- [ ] `list_reminders` for "tomorrow" respects the user's time zone
