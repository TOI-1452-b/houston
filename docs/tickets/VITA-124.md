# VITA-124 · Calendar v2: busy blockers, move between calendars, find free time, time-blocking for tasks

Milestone: 8 · Calendar
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA. Builds on the Calendar page ticket; same design language.

## Busy blockers (the biggest relief between calendars)

- [ ] Rules per pair of calendars, e.g. "Microsoft · Work → Google · Personal" and back
- [ ] Every event in the source creates a private **"Busy"** block in the target (title, attendees and notes are not copied); updates and deletes follow
- [ ] Blockers are tagged so they are never mirrored again (no loops) and are hidden from conflict detection
- [ ] Proton can be a source, never a target (read-only)
- [ ] Settings card "Busy blockers" on the Calendar page: list of rules, on/off, "Only during work hours", "Skip all-day"

## Move between calendars

- [ ] Drag an event onto another calendar in the sidebar, or change the calendar in the side panel
- [ ] Same provider: native move; different providers: create in target + delete in source, keep title, time, notes, video link; attendees are informed only after confirmation

## Find free time

- [ ] "Find time" button: duration (30 min / 1 h / 2 h), range (today, this week), only work hours; free slots across **all** calendars are highlighted in the grid; click a slot → new event pre-filled

## Time-blocking for tasks

- [ ] Tasks with a due time appear as thin bars in the grid (not as events)
- [ ] Drag a task from a small "Tasks" drawer into the grid → creates an event "Focus: {task}" in the smart target calendar, linked to the task; done task → block can be removed

## Acceptance criteria

- [ ] With blockers Work → Personal on, a new work meeting shows as "Busy" in Google within one sync cycle
- [ ] Moving Google → iCloud keeps all fields and leaves no copy behind
- [ ] Find time never suggests a slot that overlaps any visible calendar
