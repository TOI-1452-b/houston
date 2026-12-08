# VITA-90 · Data model and migrations

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA.

## Goal

All tables the sections need, so later tickets only add queries and UI.

## Tables

* **projects:** name, description, status (`building`, `planning`, `daily`, `at_risk`, `done`), progress, sort
* **milestones:** project, name, description, start date, target date, completed at, reminder, position, created at, created by, updated at, updated by
* **tasks:** project (optional), milestone (optional), title, description, status (`backlog`, `todo`, `in_progress`, `done`), **position** (order within a column), priority (`high`, `medium`, `low`), start date, due at (date + optional time), started at, completed at, estimate (minutes), reminder, source (`ui`, `mcp`, `news`, `mail`), linked news item / mail / calendar event / book (optional), created at, created by, updated at, updated by
* **task_checklist_items:** task, text, done, position, done at
* **activity:** project, text, actor (`user`, `claude_mcp`, `system`), created at
* **sources:** name, url, category (`tech`, `yc`, `world`, `research`), fetch interval, active
* **items:** source, guid, url, title, summary, published at, category, dedup hash
* **item_scores:** item, score 0–100, matched rule, reason, model, tier (`urgent`, `important`, `normal`), dismissed at
* **urgency_rules:** name, match terms, weight, active; **urgency_settings:** base prompt, threshold, model, notify mode
* **books:** title, author, file path, pages, pinned, cover path, cover source (`page1`, `generated`)
* **reading_positions:** book, page, updated at; **reading_sessions:** book, date, pages read; **reading_goals:** book, finish by or pages per period; **highlights:** book, page, text
* **mcp_calls:** tool, args summary, result status, created at

## Acceptance criteria

- [ ] Migrations create all tables with foreign keys and indexes on dates and status columns
- [ ] Seed script fills sample data that matches the design canvas (5 projects, \~25 tasks, 6 sources, 1 pinned book)
- [ ] Only one pinned book at a time (constraint or enforced in code)
