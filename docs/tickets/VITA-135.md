# VITA-135 · MCP tools: Notes – write notes, checklists, tables and diagrams from Claude

Milestone: 10 · Notes
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Sub-issue of the MCP server. Only listed while the Notes widget is on the dashboard (VITA-132).

## Examples from Claude Desktop

* "Add 'call the notary' to my quick note"
* "Make a note with a table of the data room folders and who can see them"
* "Draw the approval flow as a diagram in the Atlas note"

## Tools

| Tool | Does |
| -- | -- |
| `list_notes` / `search_notes` | Folders, tags, pinned, text query (incl. checklist items and table cells) |
| `get_note` | Note as Markdown (tables as Markdown tables, checklists as `- [ ]`), plus diagram JSON and a list of sketches/attachments |
| `create_note` / `update_note` | From Markdown; title, folder, tags, pinned |
| `append_to_note` | Append text, checklist items or a table at the end or under a heading |
| `add_to_quick_note` | Shortcut for the overview widget |
| `toggle_note_checklist_item` | Check / uncheck by text or index |
| `set_table` | Replace or insert a table (rows + header) |
| `upsert_diagram` | Create or update a React Flow diagram block from `{nodes, edges}` or a simple text form ("Request -> Approval -> Data room; Approval -.-> Escalate (48 h)") with auto-layout |
| `delete_note` | Needs `confirm: true`; goes to "Recently deleted" for 30 days |

## Rules

- [ ] Locked notes: only title and "locked" are returned, never the content
- [ ] Sketches can't be drawn via MCP (read as image only)
- [ ] Every write shows "edited by Claude · MCP" in the note's history
- [ ] Deep link in every response (`/notes/{id}`)

## Acceptance criteria

- [ ] `upsert_diagram` with the text form produces a readable, auto-laid-out diagram in the editor
- [ ] A note created via MCP with a table and checklist renders correctly on the Notes page
