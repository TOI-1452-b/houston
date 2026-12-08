# VITA-97 · Projects, tasks and milestones API (with activity log)

Milestone: 4 · Projects & tasks
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA.

## Goal

One service layer for projects, tasks and milestones that the UI and the MCP server both use, so every change lands in the activity log.

## Acceptance criteria

- [ ] Create, update, delete, list for projects, milestones and tasks; tasks filter by project, status, due date
- [ ] Every write takes an `actor` (`user`, `claude_mcp`, `system`) and writes one line to `activity` (field, old → new for status and dates)
- [ ] Timestamps are set by the service, never by the client: `created_at/by` on create, `updated_at/by` on every change, `started_at` the first time a task enters In progress, `completed_at` when it enters Done (cleared when it leaves Done); milestone `completed_at` when marked done
- [ ] `moveTask(id, column, position)` handles drag & drop: reorders positions in the old and new column in one transaction
- [ ] Milestone status is computed: done / late (target date passed, not done) / in progress (start date passed) / planned
- [ ] Checklist CRUD with progress per task
- [ ] Project progress = done milestones / all milestones (or manual override)
- [ ] "Behind plan" = days since the earliest open milestone's due date; status switches to `at_risk` when > 0 unless set manually
- [ ] "Due today" uses `Europe/Berlin`
- [ ] Unit tests for progress and behind-plan rules
