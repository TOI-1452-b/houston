# VITA-118 · Layout & behavior rules: fixed navigation, aligned cards, scroll areas instead of long cards

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. Applies to **every page and every card**. Each page ticket must meet these rules before it counts as done.

## Why

In the first designs, the Settings section menu scrolled out of view, cards in one row ended at different heights, and long lists made cards very tall. None of that should happen in the app.

## 1. Navigation always stays visible

- [ ] **App shell = one screen tall.** The page root is `100dvh` high. The header (logo/breadcrumb, ⌘K search, MCP chip, profile pill) never scrolls away; only the content area below it scrolls.
- [ ] **Side menus stay in place** (e.g. Settings sections). Only the content column next to them scrolls. The active entry follows the section in view (IntersectionObserver), clicking jumps to it.
- [ ] Tabs and filters that belong to a list (e.g. feed tabs All / Tech / YC …) stay at the top of their card while the list scrolls.
- [ ] Phone width: header stays on top; side menus turn into a horizontal pill row above the content that also stays visible.
- [ ] Browser back/forward and deep links (`/settings#notifications`) restore the scroll position of the content area, not of the window.

## 2. Cards in a row are aligned

- [ ] Cards next to each other always have the **same top and the same bottom** (row with `align-items: stretch`, grid rows `1fr`). No card ends 30 px above its neighbor.
- [ ] If one card has less content, it fills the height with empty space at the bottom, not by stretching its fields.
- [ ] Stacked cards in a column (e.g. MCP + Sources) share the height of the neighbor column; the last card takes the rest (`flex: 1`).
- [ ] Gaps are always 16 px between cards, 24 px between card groups.
- [ ] Inputs and selects in one row have the same height; labels align on one line.

## 3. Scroll areas instead of endlessly long cards

- [ ] Any list that can grow (feed, sources, rules, tasks, activity, library, highlights, sessions) lives in a **ScrollArea** inside its card, with a max height:

| List | Max height |
| -- | -- |
| News feed | 560 px |
| Due today / task lists | 280 px |
| Urgency rules | 230 px |
| Sources | rest of the column, max 300 px |
| Library | 240 px |
| Activity | 200 px |
| Top 3 on the overview | 132 px |

- [ ] ScrollArea: thin scrollbar in the dark style, soft fade at the bottom edge when more content follows (and at the top once scrolled), keyboard focusable, scroll wheel doesn't scroll the page while the area still has room
- [ ] A card's header (title, buttons) never scrolls with the list
- [ ] Very long lists load more at the end (infinite scroll or "Load more") instead of rendering everything

## 4. Element behavior

- [ ] Hover: tiles lift 2 px and lighten; rows get a soft highlight; buttons lighten. 150–250 ms ease-out, no bouncing.
- [ ] Focus: visible ring on every clickable element (2 px, light, offset 2 px)
- [ ] Menus and popovers (profile menu, ⓘ tips): open on hover **and** click/Enter, close delay \~150 ms, Esc closes, never cut off by the window edge (flip to the other side)
- [ ] Overlays (⌘K palette, modals): dim the page, lock the page scroll, Esc closes, focus is trapped inside and returns afterwards
- [ ] Loading: skeleton shapes in the card's final size, no layout jump when data arrives
- [ ] Empty states: short sentence + one action, in the card's normal size
- [ ] Respect `prefers-reduced-motion`

## Acceptance criteria

- [ ] On a 1440×900 and a 390×844 screen, the header and every side menu stay visible while scrolling on all pages
- [ ] No row of cards has different bottom edges (checked on Overview, News, Reading, Assistant, Settings)
- [ ] No card grows taller than the screen because of a list; lists scroll inside
- [ ] Shared components `AppShell`, `SideNav`, `CardRow`, `ScrollArea` exist in the component library (VITA-91) and every page uses them
