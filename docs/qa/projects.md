# QA: Projects & tasks

Tested 2026-12-11, branch `claude/qa-projects-4936ee` (from `main` at ccb20af). Dev server on :3224, own DB `houston_qa_proj`
with `pnpm db:seed --sample`, `DEV_AUTH_BYPASS=true`. Tested in the in-app browser at 1440×900, 1280×800 and 375×812
(mobile emulation). MCP tested against this instance only (`POST /mcp` on :3224 with a QA-only token in the QA DB).
Specs: VITA-97, VITA-98, VITA-99, VITA-110, `docs/design/project/ProjectDetail.dc.html`, `Projects.dc.html`.

**Counts:** blocker 0 · major 5 · minor 9 · polish 8 (22 findings).

**Fixed (approved: all major + minor):** PROJ-1 to PROJ-14, on this branch. Polish PROJ-15 to PROJ-22 are still open.
Milestone status now offers only real changes (Start today / Mark done / Reopen) and never erases dates. Board columns fit their cards,
with Add task at the bottom and a "No tasks match these filters" message. The milestone panel can add, link and remove tasks.
Description checklists can be ticked. Task links show the subject or title, mail opens its thread, and missing targets are refused.
Undo restores the completion time. The board refreshes on focus and every 30 s (not during a drag or while editing).
"1h30" is read as 90 min, and text the parser can't read is rejected. Escape keeps the description and focus. Archived boards keep their project
in New task. Toasts pause on hover/focus (10 s with Undo) and are announced once. Routines don't count as active projects.
Focus goes back to the card or chip after a panel closes.

## Findings

### PROJ-1 · major · Milestone status "Planned" wipes the start and completion dates
Steps: open the done milestone "Lists & schema" (start 06.11., done 13.11.) → Status → Planned.
Expected: the milestone is reopened and keeps its dates (or the user is asked first).
Actual: completion **and start date are cleared**. The milestone becomes "Late by 28 days" (target still in the past), and the project header
jumps to "28 days behind". Setting it back to Done stamps today as the completion date, so both original dates are lost.
Activity: `start date 06.11.2026 → —; completed 13.11.2026 → —`.
Suspected: `src/server/projects/service.ts:588` (`planned` clears a past `startDate`) and `:586`. UI at `src/components/projects/DetailPanel.tsx:896-913`.
Fix: "Planned" and "In progress" only clear `completedAt`, never the start date. Optional: an undo toast for status changes. Size: S.

### PROJ-2 · minor · Status select on a late milestone silently does nothing
Steps: open "Approval flow" (late by 2 days) → Status → In progress (or Planned).
Expected: a change, or a reason why not.
Actual: no request changes the state ("late" comes from the target date), and the select snaps back to "Late by 2 days" with no message.
Suspected: `DetailPanel.tsx:896-913`, `service.ts:579-590`.
Fix: while late, offer only "Done" plus a hint ("Move the target date to change this"), or open the target date picker. Size: S.

### PROJ-3 · major · Tall empty board columns and dead space (user complaint)
Steps: open any project at 1440×900. Also open an empty project, or set a filter that matches nothing (`?due=overdue`).
Expected (VITA-99 and the design): columns as tall as their cards, "+ Add" at the bottom of each column, board card hugs its content.
Actual: the board stretches to the bottom of the screen. Each column is 408 px tall at 1440×900 when 1–3 cards use about 100 px.
An empty project shows four full-height empty boxes. A filtered-empty board shows the same, with no "nothing matches" text.
On phones, columns have `min-h-[300px]`. The milestone strip is a full-width card even with one 188 px chip, and with a panel open
the panel ends at about 60% of the height while the columns beside it run to the bottom.
Suspected: `src/components/projects/ProjectView.tsx:468` (`md:min-h-[320px] md:flex-1`), `src/components/projects/Board.tsx:324` (grid `md:flex-1`),
`:338` (`min-h-[300px]`), `:358` (`md:flex-1` on the list), `:345-355` (Add in the header).
Fix: columns size to content up to the available height and scroll inside after that. Board section without `flex-1`. "+ Add task" at the
end of each column. Filtered-empty state: "No tasks match these filters · Clear filters". Size: M.

### PROJ-4 · major · Milestone panel cannot add or link tasks
Steps: open a milestone → Tasks section.
Expected: assign tasks to the milestone from here (brief: "linking tasks"; VITA-99: "tasks in this milestone").
Actual: read-only list. The empty state says "Pick this milestone in a task", so the user has to open each task one by one.
Suspected: `DetailPanel.tsx:972-994`.
Fix: "+ Add task" (inline title, creates the task with `milestoneId`) and "Link existing task" (select of project tasks without a milestone). Size: M.

### PROJ-5 · major · Markdown checklists in descriptions can't be ticked
Steps: task description `- [ ] check routing table` / `- [x] reproduce bug`, then click a box.
Expected: the box toggles and the description is saved.
Actual: boxes render `disabled` (grey native checkbox **plus** a list bullet). Clicking does nothing, not even enter edit mode.
Suspected: `src/components/projects/Markdown.tsx:10-23` (marked's default task-list renderer), `:63-82`, `DetailPanel.tsx:64` (`[&_ul]:list-disc`).
Fix: custom `checkbox`/`listitem` renderer with an enabled, themed box and a data index. A click toggles the n-th `[ ]`/`[x]` in the source and calls
`onSave`. No bullet on task items. Same component as the milestone description. Size: S–M.

### PROJ-6 · major · Linked mail opens the inbox, not the mail; links are unlabelled and unchecked
Steps: task panel → Linked → Mail → 1 → Enter, then click "Mail · #1".
Expected: the mail opens, and the link shows its subject.
Actual: `/mail?id=1`. The mail page reads `thread`, not `id`, so it shows the Focus inbox. Tasks made from mail (`makeTaskFromMail` sets
`linkedMailId`) have the same broken link. Labels stay generic ("Mail · #1", "Calendar · event #N") although the mail and calendar tables exist now.
Non-existent IDs: mail and event 99999 are accepted (dead links). Book 99999 returns a raw SQL error ("Failed query: update "tasks" set …") to the UI and MCP.
Suspected: `src/server/projects/service.ts:1043-1057` (`taskLinks`), `:1060-1079` (`linkTask`, no existence check).
Fix: look up the mail subject and threadId → `/mail?thread=…`, and the event title. Validate the target in `linkTask` ("Mail #99999 not found").
Size: S–M. Cross-area: `src/components/reminders/ReminderDetail.tsx:93` also builds `/mail?id=` (reminders owner).

### PROJ-7 · minor · Undo of a move out of Done loses the original completion date
Steps: move "Add audit log" (Done 08.12.) to In progress, then Undo.
Expected: back in Done with "Done 08.12.".
Actual: "Done 11.12." (now). This also skews the weekly done % stats.
Suspected: `ProjectView.tsx:236-242` (undo calls `moveTaskAction` only), `service.ts:846` (`statusTimestamps`).
Fix: the undo passes the old `completedAt`/`startedAt` (extend `moveTaskAction` with an optional restore of timestamps). Size: S.

### PROJ-8 · minor · The board doesn't refresh when Claude (MCP) or another tab changes it
Steps: keep `/projects/1` open, then call MCP `add_task` and `move_task`.
Expected: the board shows Claude's changes (VITA-99: everything is also possible via MCP).
Actual: still stale after 15 s and until a manual reload. Dragging a stale card works on old positions.
Suspected: no refresh in `src/components/projects/*`.
Fix: `router.refresh()` on `visibilitychange`/focus plus a light poll (about 30 s while visible), skipped during a drag or open edit. Size: S.

### PROJ-9 · minor · Estimate "1h30" is saved as "1 h"
Steps: task panel → Estimate → `1h30` → Enter.
Actual: "1 h". The 30 minutes are dropped silently. Text the parser doesn't use is ignored in general.
Suspected: `src/components/projects/format.ts:66-80` (`parseEstimate`).
Fix: a bare number after an `h` counts as minutes. Throw when unparsed characters remain. Add unit tests. Size: S.

### PROJ-10 · minor · Escape in the description editor throws away everything typed
Steps: click the description, type several lines, press Escape.
Actual: the text is gone, with no warning and no undo (blur saves, Escape discards).
Suspected: `Markdown.tsx:52-57`.
Fix: Escape saves like blur (Linear-style), or discards only when nothing changed. Size: S.

### PROJ-11 · minor · On an archived project, "New task" defaults to "No project"
Steps: archive a project, stay on its board, click New task.
Actual: the project select shows "No project" (archived projects are not in the options). The task is created loose and doesn't show on the board.
The task panel's Project select shows "No project" for tasks in an archived project too.
Suspected: `src/server/projects/service.ts:1231-1237` (`projectOptions`), `src/app/(app)/projects/[id]/page.tsx:38,61`.
Fix: include the current project in the options even when archived (or hide New task on archived boards). Size: S.

### PROJ-12 · minor · Undo toasts vanish after 6 s and don't pause
Steps: drag a card, move the mouse to Undo after a few seconds.
Actual: the toast is gone. It doesn't pause on hover or focus, so keyboard users can hardly reach Undo. `role="status"` inside an `aria-live` region
announces each toast twice.
Suspected: `src/components/projects/Toast.tsx:28`, `:44-50`.
Fix: pause on hover and focus-within, 10 s for toasts with an action, one live region. Size: S.

### PROJ-13 · minor · Active project count differs between the list and the overview/MCP
The list says "4 active projects" (routines apart, VITA-145). The overview widget says "24 open tasks in 5 projects", and MCP `get_project_stats.activeProjects` = 5.
Suspected: `service.ts:1197-1199` (counts `daily` projects).
Fix: exclude `daily` from `activeProjects` (or name routines separately in the widget). Size: S.

### PROJ-14 · minor · Focus is lost when closing a panel or leaving the title editor
Steps: focus a card, Enter (panel opens), Escape (panel closes). Separately: edit the title, Escape or Enter.
Actual: focus lands on `<body>`, so the next Tab starts at the top of the page. Note: the in-app browser pane was hidden during this test, which can affect
`requestAnimationFrame`-based restore. Re-check with the pane visible before fixing.
Suspected: `DetailPanel.tsx:299-315` (restore through rAF and the opener captured at mount), `:268-279` (title blurs itself).
Fix: on close, focus `[data-card-id=<task>]` (or the milestone chip) by id instead of a stored node. Keep focus on the title after Esc/Enter. Size: S.

### PROJ-15 · polish · A late next milestone looks normal in the projects list
"Approval flow 09.12." is 2 days late but shows in the normal colour, with no "late".
`src/app/(app)/projects/page.tsx:220-232`. Fix: accent colour + "late". Size: XS.

### PROJ-16 · polish · The Done column has no single order
Status → Done in the panel appends to the bottom (`service.ts:757-762`). MCP `complete_task` and the Due list tick put the task at the top (`service.ts:884`).
A drag puts it where dropped. Fix: one rule (newest on top). Size: XS.

### PROJ-17 · polish · Checklist items can't be renamed or reordered
The service has `updateChecklistItem`; the panel offers only add, tick and remove (`DetailPanel.tsx:722-791`). Removing has no undo. Size: S.

### PROJ-18 · polish · Milestones are not in ⌘K search
"approval" finds the task but not the milestone "Approval flow". `src/lib/search/projects.ts`. Size: S.

### PROJ-19 · polish · The New task dialog ignores board filters and says nothing when the task is hidden
With the filters Milestone=Notifications and Priority=Low, a dialog task is created as medium priority with no milestone, so it is hidden. The toast says only "Task added · Open".
The dialog has no milestone or priority fields (`src/components/projects/NewTaskButton.tsx`). Inline add already handles this well. Size: S.

### PROJ-20 · polish · Delete confirmation focuses the destructive button
"Delete project" has `autoFocus`, so a stray Enter deletes the project and its tasks. `src/components/projects/ProjectSettings.tsx:118`. Focus "Keep". Size: XS.

### PROJ-21 · polish · Accent ring on the whole panel when it opens; hard-coded colours
The panel (`aside tabIndex=-1`, focused on open) shows a 1 px accent outline (`DetailPanel.tsx:306-308`, `globals.css` focus rules). Check this together
with the "fix-doubled-focus-ring" session. Hex values instead of tokens: milestone dots `ProjectView.tsx:429-444`, columns `Board.tsx:339,343,449`. Size: XS.

### PROJ-22 · polish · Phone details
The bottom sheet has no backdrop and no swipe-to-close (`DetailPanel.tsx:348`). At 375 px the inner scroll pane's scrollbar sits on the right edge of the
cards. Two nested vertical scrollers (page pane + 560 px column lists). Size: S.

## Cross-area (not fixed here)
- **Shared Postgres runs out of connections.** Every dev server/worker holds `postgres(url, { max: 10 })` with no idle timeout (`src/db/index.ts:17`).
  10 QA processes = 100 = Postgres' limit, so psql/seed/tests fail with "too many clients". Details are in the notes folder (`qa-postgres-connections.md`).
- `makeTaskFromMail` (`src/server/mail/actions.ts:93-111`) inserts the task directly: no position, and no line in the projects activity log.
- `src/components/reminders/ReminderDetail.tsx:93` uses `/mail?id=` (see PROJ-6).

## What works
- List: counts, at-risk first, whole-row links, progress bars (P1 40% = 2/5 done milestones; P2 70% manual), open counts match the DB, Due card
  (overdue/today split, times, tick + Undo restores column), Routines card, archived toggle, phone layout.
- Create project (focus in Name, Enter submits, opens the new board). Settings: name, description, manual status, manual progress, back to Automatic,
  dialog shows saved values. Archive (stays, toast + Undo, "Restore project"), Restore, Delete with inline confirm → back to the list.
- Board: mouse drag between and within columns, drop indicator, lifted card, announcements, Undo toast. Keyboard Space/arrows/Space and Esc cancel.
  Started/Completed stamps on moves, header counts update optimistically. Filters (milestone, none, priority, overdue, this week, Created by Claude)
  are in the URL and correct. Inline add in every column inherits the milestone and priority filters; Esc closes. Double Enter on "Add milestone" creates only one.
- Task panel: inline title (Enter saves, Esc reverts, empty reverts), status, priority, project move (toast + Open), milestone, start, due date + time + clear,
  completed (editable), estimate, reminder (round trip in Europe/Berlin), Markdown render with HTML escaped and `javascript:` links dropped,
  checklist add/tick/remove with counts on the card, delete + Undo (checklist restored), meta line "Created … by Claude · edited … by you".
- Milestone panel: name, start/target/completed/reminder pickers, description, task list with progress, delete with confirm.
- Activity panel: every UI and MCP write logged with actor ("You", "Claude · MCP", "System"), field old → new for dates and status.
- MCP: `add_task` → "By Claude" chip and filter, `move_task` logs like the UI, `delete_task` without `confirm` refuses and shows what would go,
  `get_project_stats`/`list_projects` agree with the UI except PROJ-13. Search finds tasks by title and `TASK-12`. Overview widget renders.
- Warm panel open about 110 ms. No console errors or server errors seen during the session.

## Not tested / limits
- Touch long-press drag: the emulator sends mouse clicks.
- Native date/time picker popups (not in screenshots). Values were set through the hidden inputs, the same `onChange` path.
- Reminder delivery (notifications session) and the `projects.at-risk` worker job (status refresh on writes was checked).
- Light mode: the app is dark-only (`globals.css` tokens).
- Real screen reader output. Only the live-region text was checked.
- Timing and focus behaviour while the browser pane was hidden (see PROJ-14). Some 1280×800 measurements came back empty for the same reason.
