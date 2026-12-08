# VITA-99 · Project detail (L3): Kanban with drag & drop, milestones, task/milestone detail panel with dates, collapsed activity

Milestone: 4 · Projects & tasks
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L3 · Project detail (Kanban)" (drag & drop works in Play mode). Follows the layout & behavior rules (VITA-118). **Everything on this page is also possible via MCP** (VITA-110).

## Layout

* Header: breadcrumb `Overview / Projects / {name}`, **Project settings**, **+ Add task**
* Left (scrolls): title block with status (accent when at risk, "x days behind"), KPI cards (Progress, Open, Behind, Due), **Milestones**, **Board**, **Activity**
* Right: **detail panel** (380 px, own scroll, stays open while you work on the board; Esc or ✕ closes; on phone it becomes a bottom sheet)

## Kanban board

- [ ] Columns **Backlog · To do · In progress · Done** with counts; "+ Add" at the bottom of each column (inline title, Enter saves)
- [ ] **Drag & drop with the mouse** between columns and within a column (order is saved); drop zone highlights while dragging; card shows a lifted state
- [ ] Also works with **touch** (long-press to pick up) and **keyboard** (Space to pick up, arrows to move, Space to drop, Esc to cancel; screen reader announcements)
- [ ] Card: title, priority dot (High / Medium / Low), due chip (yellow "today", accent "overdue x h"), milestone chip, "✦ Claude" if created via MCP; done cards are dimmed with strikethrough
- [ ] Moving to **Done** sets "Completed" to now; moving out of Done clears it; moving to **In progress** sets "Started" the first time
- [ ] Filters above the board: Milestone, Priority, Due (overdue, this week), "Created by Claude"; board scrolls sideways on small screens
- [ ] Optimistic update with undo toast ("Moved to Done · Undo")

## Milestones

- [ ] Timeline with one entry per milestone: dot (done = filled, late = accent, planned = outline), name, **start → target** date range, state ("done 24.11.", "late · 2 d", "planned"); "+ Milestone"
- [ ] Click opens the **milestone panel**

## Detail panel – task

- [ ] Title, status, milestone, priority, **start date**, **due date** (date + optional time), **completed** (auto, editable), **estimate**, reminder (uses notifications, VITA-117)
- [ ] Read-only: **created** (date, time, by You / Claude · MCP), **last updated** (date, time, by)
- [ ] Description (markdown), **checklist** (sub-to-dos with progress "2 of 4"), **links** (mail, calendar event, news item, book), Delete (with undo), id `TASK-xx`

## Detail panel – milestone

- [ ] Name, status (planned / in progress / done / late – late is computed), **start date**, **target date**, **completed date**, reminder, description, tasks in this milestone with progress, created / updated stamps, id `MS-x`

## Activity

- [ ] **Collapsed by default**: one row "Activity · 12 entries · last: today 09:40" with Show / Hide; expanded list scrolls inside (max 220 px); remembers the state per user
- [ ] Every entry: time, what changed (field + old → new for dates and status), actor (You, Claude · MCP, System)

## Acceptance criteria

- [ ] Drag a card from "To do" to "Done" with the mouse: it moves, completed date is set, progress and KPIs update, activity logs it
- [ ] The same move via MCP (`move_task`) gives exactly the same result and activity entry
- [ ] All dates shown in the user's time zone and date format (Settings)
- [ ] Activity is collapsed on first visit
