# VITA-133 · Notes: quick-note widget + Notes page with rich editor (Apple-Notes-style features, React Flow diagrams, sketches, tables)

Milestone: 10 · Notes
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Notes" and the "Quick note" widget on the overview. Follows the layout & behavior rules (VITA-118) and the widget rule (VITA-132: Notes is only active while its widget is on the dashboard).

## Widget on the overview

- [ ] Sizes **S** (default in the seed: quick note with up to 3 checklist lines + "+ Jot something…" input), **M** (quick note + 3 latest notes), **L** (one pinned note fully editable)
- [ ] Typing in the widget saves to the "Quick note" (autosave, no button); Enter adds a checklist line
- [ ] "Notes →" opens the Notes page; the rest of the widget is for typing (no whole-tile link here)

## Notes page

- [ ] Header: breadcrumb, **+ New note**
- [ ] Left: search (text, `#tags`, checklist items), folder / tag pills (All, Quick, Projects, #ideas, Diagrams …), **Pinned** and date groups (Today, This week, Earlier), each row with title, time, snippet and block types
- [ ] Right: editor with toolbar, autosave (every 1 s, "edited x min ago"), created date and tags on top

## Editor (Tiptap / ProseMirror)

Everything people use in Apple Notes, plus diagrams:

- [ ] **Text styles:** Title, Heading, Subheading, Body, Monostyled; bold, italic, underline, strikethrough, **highlight** (5 colors), links
- [ ] **Lists:** checklist (round checkboxes, "move checked to bottom"), bulleted, numbered, dashed; indent / outdent; **collapsible sections** under headings
- [ ] **Tables:** add / remove rows and columns, header row, resize columns, Tab to move, paste from Excel / Sheets
- [ ] **Diagram block (React Flow):** nodes (box, rounded, decision diamond, note), edges with arrows and labels, drag to connect, auto-layout (dagre/elk), snap to grid, minimap off by default, fit view, dark theme matching the dashboard; stored as JSON (nodes + edges) in the note
- [ ] **Sketch block:** pen, marker, eraser, lasso, 5 colors, stroke smoothing (perfect-freehand), works with mouse, touch and Apple Pencil in the browser; stored as vector strokes, rendered as SVG
- [ ] **Images and files:** paste / drop, stored in RustFS (`notes/{noteId}/…`), image preview, PDF opens in the reader
- [ ] **Links to dashboard items:** `@` or "Link" to a task, project, mail, calendar event or book (shows as a chip, click opens it)
- [ ] **Tags** with `#`, **pin**, **lock** (note encrypted with a separate passphrase in the browser, content never stored in clear text), **folders**
- [ ] **Slash menu** `/` for all blocks; Markdown shortcuts (`- [ ]`, `#`, `**`, `|` table)
- [ ] Version history (last 30 versions per note, restore), undo/redo
- [ ] Export a note as Markdown, PDF or image

## Data

- [ ] Tables `notes` (title, folder, tags, pinned, locked, doc JSON, plain text for search, created / updated at+by), `note_versions`, attachments in RustFS
- [ ] Full-text search over title, text, checklist items and table cells (Postgres `tsvector`)

## Acceptance criteria

- [ ] A note with checklist, table, diagram and sketch reloads exactly as saved
- [ ] Quick note widget and Notes page show the same note live (edit in one, the other updates)
- [ ] Diagram editing works with mouse and keyboard (delete, arrow keys move nodes)
- [ ] Removing the Notes widget hides the Notes page and its MCP tools (VITA-132); data stays
