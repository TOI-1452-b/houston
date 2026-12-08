# VITA-105 · Overview (L1): bento tiles with key numbers

Milestone: 2 · Overview (L1)
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L1 · Overview".

## Goal

One calm screen with only the numbers that matter. Every tile is the link into its section. No "Open …" buttons.

## Layout

Greeting line ("Tuesday · 8 December · 14:31") and headline ("Good afternoon, Lenny. Three things need you." – the number is the urgent count). Then a bento grid, two rows:

* **News & urgent** (wide, about 60 %): chip "3 urgent", big number of new items + "17 important", in the middle a small **scrollable "Top 3 now" list** (round score badge, one-line title, source · time), on the right rounded bars by category → `/news`
* **Projects & tasks** (about 40 %): chip "1 at risk", big "due today" number, ring "this week % done", 3 projects with rounded bars (at risk in accent) → `/projects`
* **Reading** (small): ring with %, page x / y, pages per day, "on track", and below a **book card with cover**, title, author → `/reading`
* **Assistant** (small): MCP calls today, last tool + time → `/assistant`
* **Last 7 days** (wide): smooth curves for tasks done and pages read, today highlighted

## Acceptance criteria

- [ ] One endpoint `/api/overview` returns all numbers in a single query round (target < 150 ms)
- [ ] Whole tiles are links; hover lifts 2 px and lightens; keyboard focus visible
- [ ] Top 3 list scrolls inside the tile without moving the page
- [ ] Numbers refresh every 60 s without a page reload
- [ ] Empty states: no urgent items → chip "All clear"; no pinned book → "Pin a book"
- [ ] Phone width: tiles stack in the order News, Projects, Reading, Assistant, Last 7 days
