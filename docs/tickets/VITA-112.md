# VITA-112 · MCP tools: Overview, Assistant stats and Settings (no secrets)

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Covers the Overview (L1), the Assistant KPIs and MCP card, and the Settings page.

## Tools

| Tool | UI counterpart |
| -- | -- |
| `get_overview` | Whole overview in one call: greeting, urgent count, every tile, last 7 days chart data (extends VITA-103) |
| `get_assistant_stats` | MCP calls today, last tool, items scored today |
| `list_mcp_calls` | Recent MCP calls (tool, time, ok/error) |
| `list_mcp_tools` | Tool chips on the MCP card |
| `get_settings` | Profile and preferences. Secret fields only as `{name, status}` |
| `update_settings` | Name, email for digests, time zone, language, date format, week start |
| `list_env` | Names and "set / not set" status of all env variables. Never values. |

## Not available via MCP (by design)

* Reading, setting, testing or rotating the Anthropic key, SMTP / Resend credentials, the MCP token, the auth secret, database or RustFS credentials
* Changing the login password
  These stay in the Settings page UI only.

## Acceptance criteria

- [ ] Changing the time zone via MCP changes "due today", streaks and greeting time in the UI
- [ ] `get_settings` and `list_env` pass the secrets test from the guardrails ticket
