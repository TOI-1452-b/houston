# VITA-96 · News & urgent section (L2)

Milestone: 3 · News & urgent
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · News & Urgent".

## Goal

The page behind the News tile: what is urgent, then the full feed.

## Acceptance criteria

- [ ] Breadcrumb `Overview / News & urgent`, line "Updated 14:30 · next fetch in 12 min"
- [ ] KPI cards: Urgent (accent), Important, New today, Sources
- [ ] Urgent card: items above the threshold, sorted by score. Each row: round score badge, title, source · matched rule, buttons **Make task** (creates a task linked to the item, asks for the project) and **Dismiss** (hides it, keeps the score)
- [ ] Feed card: pill tabs All / Tech / YC / World / Research, rows with time, title, AI one-line summary, source · category. Click opens the article in a new tab.
- [ ] "Today by source" card with rounded bars
- [ ] Infinite scroll or "Load more" in the feed; empty state when a filter has no items
