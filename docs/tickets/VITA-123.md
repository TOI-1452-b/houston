# VITA-123 · Calendar page (L2) + overview tile: all calendars in one place, clear and focused

Milestone: 8 · Calendar
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Calendar" and the Calendar tile on "L1 · Overview". Follows the layout & behavior rules (VITA-118).

## Goal

Google, Microsoft, iCloud and Proton in one view, so switching between calendar apps is no longer needed. No reinventing: the patterns people know from Fantastical, Notion Calendar and Outlook, in the dashboard style.

## Overview tile (L1)

- [ ] Big number "events today", "x h free", next event card ("Next · in 28 min", title, time, source), day bar 08–20 with colored blocks and a now-line, chip "4 calendars · synced" or "1 needs reconnect"
- [ ] Conflict today → chip "1 conflict" in accent
- [ ] Whole tile links to `/calendar`

## Page layout (L2)

- [ ] Header: breadcrumb, Day / Week / Month switch, ‹ Today ›, **+ New event**
- [ ] KPI cards: events today, free today, this week, next free hour
- [ ] Left **Calendars** card: per account and calendar a row with color, alias, account, mode chip (Two-way / Read-only), sync freshness, show/hide; "+ Connect calendar"; "New events go to" selector
- [ ] Right week grid: hours scroll inside the card, now-line, today highlighted, legend with names (colors never the only cue)

## Clarity features (v1)

- [ ] **Own colors and names:** click the color dot → palette of 8 colors tested for contrast on dark; rename to an alias ("Work", "Family"). Stored per calendar.
- [ ] **Solo:** Alt-click (or long-press) a calendar shows only that one; again restores all
- [ ] **Sidebar hover:** hovering a calendar highlights its events and dims the rest (opacity 0.35)
- [ ] **Filter pills** above the grid: Meetings (with attendees) · Focus · All-day · Hide declined · Hide busy blockers. Search across all calendars; also in ⌘K ("calendar: notary")
- [ ] **Work hours shaded**, optional second time zone column, week numbers
- [ ] **Hover card** on an event (300 ms delay): time, calendar, location, attendees, first lines of notes, **Join** button for Meet / Teams / Zoom links
- [ ] **Click opens a side panel** (not a modal): view and edit, change calendar, delete; week stays visible; Esc closes
- [ ] **Merged duplicates** shown as one block with all source badges
- [ ] **Conflicts:** overlapping events from different calendars get an accent outline and a "Conflict" chip; click shows both
- [ ] **Smart target calendar** in the new-event form, pre-selected by rule, changeable with one click; read-only calendars never offered
- [ ] **Quick create:** click-drag on the grid creates an event with the drawn time
- [ ] **Keyboard:** T today, D / W / M view, ← → previous / next, N new event, / search, Esc close
- [ ] **Sync status** per account: last sync, error with "Reconnect", "Sync now"

## Acceptance criteria

- [ ] Changing a color or alias updates grid, legend, overview tile and MCP output at once
- [ ] Hover card never covers the hovered event and never leaves the window
- [ ] Read-only (Proton) events show a lock and no edit actions anywhere
- [ ] Works at phone width: Day view by default, calendars card collapses into a pill row
