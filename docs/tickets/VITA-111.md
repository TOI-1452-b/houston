# VITA-111 · MCP tools: Reading (library, pin, page, goal, highlights, cover)

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Covers the Reading tile (L1) and Reading section (L2).

## Tools

| Tool | UI counterpart |
| -- | -- |
| `get_reading_stats` | KPI cards: pinned %, pages/day needed, streak, finished this year; 28-day heatmap data |
| `list_books` / `get_book` | Library card; book with page, %, goal, cover source |
| `add_book_from_url` | Upload: Claude can add a PDF by URL (e.g. arXiv); direct file upload stays in the UI |
| `update_book` | Fix title and author |
| `pin_book` / `unpin_book` | Pin button |
| `set_reading_position` | Jump to page; same as turning pages in the reader |
| `log_reading_session` | "I read 15 pages on paper today" counts for streak and goal |
| `set_reading_goal` / `clear_reading_goal` | Goal card: finish by date or pages per week / month (extends VITA-103) |
| `list_highlights` / `add_highlight` / `delete_highlight` | Highlights card |
| `regenerate_cover` / `use_page1_cover` | Cover controls |
| `delete_book` | Needs `confirm` |
| `get_page_text` | Moved to VITA-116 (`get_file_text`, `summarize_file`) |

## Acceptance criteria

- [ ] `reading_progress` from VITA-103 is kept and returns the same numbers as the overview tile
- [ ] Position set via MCP shows in the reader on next open
