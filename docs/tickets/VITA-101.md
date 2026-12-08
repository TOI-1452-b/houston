# VITA-101 · Reading section (L2): PDF reader with saved position, goal, streak

Milestone: 5 · Reading
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Reading".

## Goal

Read the pinned book in the browser, never lose the page, and see whether the goal is on track.

## Acceptance criteria

- [ ] Breadcrumb `Overview / Reading`
- [ ] KPI cards: Pinned book %, Pages per day needed, Streak (days), Finished this year
- [ ] Reader card (pdf.js): title, author, "position saved hh:mm", round buttons prev / next / zoom −/+ / pin; page indicator `142 / 380`; keyboard arrows turn pages
- [ ] Position is saved on every page change (debounced) and restored on open, also across devices
- [ ] A reading session is counted when a page stays open for at least 20 s; pages read per day go to `reading_sessions`
- [ ] Highlights: select text → save with page; list in the side card
- [ ] Goal card: "Finish by" date **or** pages per week / per month; shows pages per day needed and "+N pages ahead" / "N pages behind"
- [ ] 28-day heatmap with rounded squares (4 shades by pages read)
- [ ] Streak = consecutive days with at least 1 session, in `Europe/Berlin`
