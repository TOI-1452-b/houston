# VITA-110 · MCP tools: Projects, milestones, tasks (full CRUD + project detail)

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Covers the Projects tile (L1), Projects section (L2) and Project detail (L3).

## Tools

| Tool | UI counterpart |
| -- | -- |
| `get_project_stats` | KPI cards: active, open tasks, due today, at risk; weekly done % ring |
| `list_projects` | Project table (status, progress, next milestone, open tasks) |
| `get_project` | Project detail: KPIs, milestones, task board, last 20 activity entries |
| `create_project` / `update_project` / `archive_project` / `delete_project` | Name, description, status, manual progress; delete needs `confirm` |
| `add_milestone` / `update_milestone` / `complete_milestone` / `delete_milestone` | Milestone timeline and milestone panel: name, description, **start date, target date, completed date**, reminder |
| `list_tasks` | Due today card, Kanban board (filters: column, milestone, priority, due, created by Claude) |
| `add_task` / `update_task` / `complete_task` / `reopen_task` / `delete_task` | "+ Add", detail panel, checkbox; fields: title, description, status, milestone, priority, **start date, due date (+time), estimate**, reminder; delete needs `confirm` |
| `get_task` | All fields incl. **created at/by, updated at/by, started at, completed at**, checklist, links |
| `add_checklist_item` / `toggle_checklist_item` / `delete_checklist_item` | Checklist in the task panel |
| `link_task` | Link a task to a mail, calendar event, news item or book |
| `move_task` | Same as drag & drop on the Kanban board: target column (Backlog / To do / In progress / Done), optional **position** in the column, or another project; sets started / completed timestamps like the UI |
| `get_activity` | Activity card, filter by project and actor |

## Acceptance criteria

- [ ] Core tools from VITA-103 (`list_tasks`, `add_task`, `update_task`, `update_project`) are kept and extended, not duplicated
- [ ] "Behind plan" and at-risk status come back exactly as the UI computes them
- [ ] Every write shows in the project's activity as "Claude · MCP"
