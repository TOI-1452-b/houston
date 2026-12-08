# VITA-108 · MCP tools: News & urgent (feed, dismiss, make task, save to reading)

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Covers every action of the News tile (L1) and the News section (L2).

## Tools

| Tool | UI counterpart |
| -- | -- |
| `get_news_stats` | KPI cards: urgent, important, new today, sources; counts by category and by source |
| `get_top_news` | "Top 3 now" list on the overview (param `limit`, default 3) |
| `list_news` | Feed card with tabs: filter `category` (tech, yc, world, research), `tier`, `source`, `since`, `query`; paginated |
| `get_news_item` | One item with score, matched rule, reason, AI summary, link |
| `dismiss_news_item` / `restore_news_item` | **Dismiss** button on urgent rows |
| `make_task_from_news` | **Make task**: item → task in a project, with link back to the item |
| `save_news_to_reading` | "Save to Reading" for arXiv / PDF links |
| `refresh_feeds` | Triggers an immediate fetch of all or one source |

## Acceptance criteria

- [ ] Every action in the News UI has exactly one tool above, and the result matches what the UI shows
- [ ] `make_task_from_news` writes activity "Task created from news by Claude · MCP"
- [ ] Responses include deep links (see guardrails ticket)
