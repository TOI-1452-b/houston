# VITA-125 · MCP tools: Calendar – create events from Claude that sync to the connected calendars

Milestone: 8 · Calendar
Status: Backlog
Priority: High
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Sub-issue of the MCP server. Every write goes through the sync engine's outbox, so an event created by Claude lands in **Google, Microsoft or iCloud** like one created in the UI.

## Examples from Claude Desktop

* "Put a call with the notary on Thursday at 15:00 for an hour" → event in the smart target calendar, synced to the provider
* "Create it in my work calendar and block the time in my personal one" → event in Microsoft + busy blocker in Google
* "Find 2 free hours this week for the fund thesis and block them" → finds a slot, creates "Focus: Fund thesis", links the task
* "What's tomorrow? Any conflicts?"

## Tools

| Tool | Does |
| -- | -- |
| `list_calendars` | Accounts and calendars with alias, color, provider, `can_write`, sync status |
| `list_events` | Range, calendars, filters (meetings, all-day, hide declined), query; merged duplicates returned once with all sources |
| `get_event` | One event with attendees, location, video link, source calendars |
| `create_event` | Title, start, end or duration, all-day, location, notes, attendees, video link; `calendar` optional (alias, name or id), else the smart target rule; `block_in` optional: list of calendars that get a "Busy" blocker. Returns the event, the target calendar and the sync state |
| `update_event` / `move_event` | Change time, title, notes; move to another calendar |
| `delete_event` | Needs `confirm: true`; with attendees asks whether to notify them |
| `respond_to_event` | Accept, decline, tentative (where the provider allows it) |
| `find_free_time` | Duration, range, work hours only; considers all visible calendars |
| `get_conflicts` | Overlaps in a range |
| `block_time_for_task` | Task + duration + optional range → finds a slot and creates a linked focus event |
| `update_calendar` | Alias, color, visibility, default target (no credentials) |
| `list_busy_blocker_rules` / `set_busy_blocker_rule` | v2 rules |

## Rules

- [ ] Read-only calendars (Proton) are rejected as targets with a clear message and a suggested alternative
- [ ] Times are read in the user's time zone unless Claude passes one; responses always include the time zone
- [ ] Every response has a deep link (`/calendar?date=2026-12-10&event=…`)
- [ ] Created events show "created by Claude · MCP" in the side panel and in activity
- [ ] Ambiguous request (two calendars named "Personal") → tool returns the options instead of guessing
- [ ] No credentials or tokens in any response (VITA-107)

## Acceptance criteria

- [ ] `create_event` from Claude Desktop appears in the dashboard immediately and in the provider's own app within one sync cycle
- [ ] `create_event` with `block_in` creates the event plus blockers in one call
- [ ] `find_free_time` and the Calendar page "Find time" return the same slots
