# VITA-103 · MCP server for Claude Desktop

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center` (`/mcp` route). Private project, not VITA.

## Goal

Claude Desktop can ask "What's urgent today?", "Add a task to TT Combinator" or "How far am I in my book?" and act on the dashboard.

> [!IMPORTANT]
> **Rule: everything you can do in the UI, Claude can do via MCP.** Every feature, every UI element and the Settings page get MCP tools (see sub-issues). The only exception are secrets: API keys, Resend key, MCP token, password hash. They are never returned, never writable and never logged through MCP. Tools only report "set / not set".

This ticket builds the server, auth, logging and the core tools below. The sub-issues extend coverage per area.

## Tools

| Tool | Does |
| -- | -- |
| `get_overview` | Key numbers of all four sections |
| `get_urgent` | Urgent and important items with score and reason |
| `search_news` | Search items by text, category, date |
| `list_tasks` | Filter by project, status, due |
| `add_task` | Create a task (project, title, due) |
| `update_task` | Change status, due, title |
| `update_project` | Status, description, milestone done |
| `reading_progress` | Pinned book, page, goal status |
| `set_reading_goal` | Finish date or pages per period |

## Acceptance criteria

- [ ] Streamable HTTP transport at `/mcp`, auth with `Authorization: Bearer <MCP_TOKEN>`
- [ ] All writes go through the service layer with actor `claude_mcp`, so they show in project activity
- [ ] Every call is logged in `mcp_calls` (tool, short args, ok/error) for the Assistant KPI "MCP calls today"
- [ ] Tool descriptions are short and say which IDs they need; IDs can also be names ("TT Combinator")
- [ ] README has the Claude Desktop config snippet
- [ ] Tested end to end from Claude Desktop
