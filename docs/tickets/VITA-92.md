# VITA-92 · App shell: header, ⌘K command bar, breadcrumbs, drill-down routes

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA.

## Goal

The frame every page lives in, with the drill-down structure built into the routes.

## Routes

* `/` – Level 1 Overview
* `/news`, `/projects`, `/reading`, `/assistant` – Level 2 sections
* `/projects/[id]` – Level 3 project detail

## Acceptance criteria

- [ ] Overview header: LT mark, "Command Center", centered round search field "Ask Claude, search or jump…" with ⌘K hint (clicking it opens the palette), **microphone button** right next to the search field (voice briefing, see the Voice briefing ticket), "MCP connected" chip (green when the last MCP call was under 24 h ago, grey otherwise), and on the far right a small round **gear button** that opens Settings
- [ ] **Gear button** (40 px round, same style as the microphone, gear turns slightly on hover): click or Enter opens `/settings`; tooltip "Settings (⌘,)"; `aria-label="Settings"`. There is **no profile menu**: Sign out lives in Settings › Security, Keyboard shortcuts on `?` and in ⌘K, Assistant & MCP via its tile and ⌘K
- [ ] L2/L3 header: breadcrumb `Overview / Section / Item`, each part a link up
- [ ] ⌘K opens a command palette over a dimmed page: groups **Pages**, **In settings**, **Actions**, plus search results for tasks, projects, news and books. Matching letters highlighted, ↑↓ to move, ↵ open, ⌘↵ new tab, Esc close. "settings" must find the Settings page and each of its sections (see VITA-113). Design: component "⌘K palette".
- [ ] Global shortcuts: ⌘K palette, ⌘, Settings, ? shortcut overview
- [ ] Back and forward in the browser keep the drill-down path
- [ ] Header never scrolls away: page root is one screen tall, only the content area scrolls (see layout & behavior rules ticket)
- [ ] Layout works at phone width: cards stack, header wraps
