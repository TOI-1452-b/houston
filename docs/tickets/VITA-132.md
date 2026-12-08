# VITA-132 · Flexible overview: add, remove, move and resize widgets – a module is only active when its widget is on the dashboard

Milestone: 2 · Overview (L1)
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** "L1 · Overview" shows the default layout. Follows the layout & behavior rules (VITA-118).

## Goal

The overview is a grid of widgets I arrange myself: add, remove, move, resize. And the dashboard is also the **on/off switch for features**: a module (Mail, Calendar, News, …) is only active when its widget is on the dashboard. A clean default layout comes with `db:seed`.

## Widgets (one per module)

| Widget | Module it switches on | Sizes |
| -- | -- | -- |
| News & urgent | News feed, urgency scoring | M, L, XL |
| Projects & tasks | Projects, tasks, notifications | S, M, L |
| Calendar | Calendar sync and page | S, M, L, XL |
| Mail | Mail sync, inbox, chat view | S, M, L |
| Reading | Library, reader, covers | S, M |
| Assistant | MCP stats (MCP itself always on) | S, M |
| Notes | Notes page, editor | S, M, L |
| Reminders | Reminders page, reminder sends, Telegram replies | S, M, L |
| Last 7 days | none (analytics only) | M, L, XL |

New modules later just register a widget with the same contract (`id`, `module`, `sizes`, `minRole`, `emptyState`, `component`).

## Grid and sizes

- [ ] 12-column grid, gap 16 px, row unit 160 px. Sizes: **S** = 3 cols, **M** = 4 cols, **L** = 6 cols, **XL** = 8 or 12 cols; height 1 or 2 units where the widget supports it
- [ ] Each size has its own content, not just stretched content. Example Calendar: S = next event; M = + events today and free time; L = + day bar (as in the design); XL = mini week. Mail: S = unread count; M = + box chips; L = + longest waiting
- [ ] Rows stay aligned (VITA-118): widgets in one row share top and bottom; no gaps left in the grid, items flow up
- [ ] Phone width: one column, order = layout order; sizes collapse to full width

## Edit mode

- [ ] **"Edit dashboard"** in ⌘K, as shortcut `E` on the overview, and as a button in Settings › Voice briefing next to greyed-out categories
- [ ] In edit mode: widgets get a handle (drag to move, keyboard: arrows), a size switch **S / M / L / XL** (only the sizes the widget supports), and a **remove** button; the page shows a subtle grid
- [ ] **"+ Add widget"** opens a library: each widget with a small preview, short description, what it switches on, and what it needs ("needs a connected mailbox")
- [ ] **Done** saves, **Cancel** discards, **Reset to default** restores the seeded layout (with confirmation)
- [ ] Layout saved in the DB, separately for desktop and phone; changes are animated (200 ms), no jumps

## Module on/off rule (applies to all modules)

- [ ] A module is **active only while its widget is on the dashboard** (desktop or phone layout)
- [ ] Inactive module: its page is hidden from routes, ⌘K and breadcrumbs, and its category is greyed out in Settings › Voice briefing; its **MCP tools are not listed** (MCP only exposes active modules); its background jobs (sync, scoring, notifications) stop
- [ ] **Removing** a widget asks: "Remove Mail from the dashboard? Mail sync stops and the Mail page is hidden. Your mail data and settings stay and come back when you add the widget again." Data is **never deleted** by removing a widget; a separate "Delete module data" lives in Settings
- [ ] **Adding** a widget turns the module on; if it needs setup (mailbox, calendar, Anthropic key), the widget shows a clean empty state with one action ("Connect your first mailbox")
- [ ] Deep link to an inactive module → friendly page "Mail is not on your dashboard" with **Add widget**

## Default layout (`db:seed`)

Seeded on first start, same as the design:

1. **News & urgent** (L+, 7 cols) · **Projects & tasks** (5 cols)
2. **Calendar** (L) · **Reading** (S) · **Assistant** (S) · **Reminders** (S)
3. **Mail** (L) · **Notes** (S, quick note) · **Last 7 days** (M)

Calendar and Mail start in their empty state until an account is connected. The seed also defines the phone layout (same order, full width). Reset to default uses exactly this.

## MCP

- [ ] `get_dashboard_layout`, `add_widget`, `remove_widget` (needs `confirm: true`, explains what turns off), `resize_widget`, `move_widget`, `reset_dashboard` (needs `confirm`)
- [ ] Example: "Add the mail widget in large next to the calendar" → widget added, Mail module active, MCP mail tools appear

## Acceptance criteria

- [ ] Removing the Mail widget hides `/mail`, removes Mail from ⌘K, stops mail sync and removes the mail MCP tools; adding it back restores everything with the old data
- [ ] Every widget looks right in every size it supports, on desktop and phone
- [ ] Fresh install shows the default layout from the design
- [ ] Layout and module state survive redeploys
