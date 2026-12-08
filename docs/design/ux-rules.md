# UX rules (binding for every screen)

One strict line for the whole app. Every UI change and every audit ticket (milestone "12 · UX polish") is checked against this page. If a rule and a ticket disagree, the rule wins; if a rule is wrong, change the rule here first.

Sources: Vercel Web Interface Guidelines (`web-design-guidelines` skill), Anthropic `frontend-design` skill, VITA-118 layout rules, the design files in `docs/design/project/`. Colors and type stay as in `src/app/globals.css`.

## 1. Page frame

1. **One edge.** The header and the page content share one left and right edge on every page: `px-[clamp(20px,5vw,64px)]`, no centered `max-w` column. Wide pages (calendar, mail, notes, project board) and narrow pages (settings, news) use the same edge; narrow content may stop early on the right, never start later on the left.
2. Every page renders through `Page` (or `Page full` for app-like screens with their own panes). No page builds its own outer padding.
3. Every page has exactly one `<h1>` with the page name, aligned to the edge. The breadcrumb is not a heading.
4. The header has one row on every page and every width. Page actions live in the page title row, not in the global header. On phones: logo, search icon, gear; page actions go into the title row or a `⋯` menu.
5. Vertical rhythm: 40 px from header to title, 24 px between sections, 16 px inside cards. Only these spacing steps: 4, 8, 12, 16, 24, 40.

## 2. Cards and tiles

1. **One tile anatomy:** title row (title left, at most one status badge right) → main value → one supporting line → optional detail list. Nothing else.
2. Numbers on one screen never contradict each other (e.g. "3 urgent" next to "0 important", "100%" next to "on track · 0 p/day"). If two numbers measure different things, the labels must say how.
3. A list labelled "Top 3" shows 3 items or says why fewer.
4. Stat-card rows only where the numbers lead to an action. A page does not repeat the overview tile's numbers in a row of four cards; at most one summary line under the title. On phones, stat cards become one line of chips, never a full screen of cards.
5. Charts have a labelled axis or a value on hover and a caption saying what is measured; no decorative charts.

## 3. Text and labels

1. Sentence case everywhere. **ALL CAPS only** for the tile title (one per card). Never on buttons, badges, chips, tabs, table headers or status values.
2. Monospace only for times, dates, counts and code (tokens, endpoints). Never for labels or prose.
3. At most one "·" per line. Meta lines with more facts become two lines or drop the least useful fact.
4. No "→" or "↗" in labels or headings. A link looks like a link (underline on hover) or is a button.
5. Truncation: titles get two lines (`line-clamp-2`) before `…`; never cut a title to fewer than ~12 characters; every truncated text has a `title` tooltip. Flex children get `min-w-0`.
6. Codes like "WA", "TG" are written out or shown as an icon with a label in the tooltip.
7. Copy is written for the user, not the system: "Notify me via", not "channel off". Errors say what to do next. Loading text ends with "…". Empty states invite an action ("Pin a book to see your progress").
8. Dates follow Settings › Date format through `Intl.DateTimeFormat`; dates without year only within the current year; never mix "06.12." and "08.01.2027" in one view.
9. Sample data is marked once per screen (a small "Sample data" note), not with "Sample:" in every title.

## 4. Controls

1. **Filter chips:** one row, one kind of thing. More than 5 options → a dropdown or a sidebar section. Folders, tags and content types are never mixed in one chip row.
2. A chip/tab that is selected looks selected; the list changes immediately; the state is in the URL.
3. Focus ring only for keyboard (`:focus-visible`), 2 px accent outline, never a heavy white box on click.
4. One control per job: toggles for on/off settings (no native checkboxes next to toggles), segmented control for 2–4 exclusive options, select for more.
5. A toggle never shows "on" for a feature that cannot work (e.g. WhatsApp not set up): it is disabled with a "Set up" link.
6. Icon-only buttons have `aria-label` and a tooltip. Toolbars never wrap: overflow goes into a `⋯` menu.
7. Destructive actions confirm or offer undo.
8. Every button does something visible within 100 ms (state change, spinner or toast).

## 5. Lists and overlays

1. Lists never show empty records ("Untitled · No text"): empty new items are discarded when left.
2. Repeated warnings ("! channel off" on every row) are shown once above the list.
3. Long reference lists (e.g. 148 MCP tools) are collapsed behind a count and a search.
4. Overlays (palette, menus, popovers) never cover the element that opened them, close on Esc and outside click, and show "Searching…" instead of "No matches" while loading.
5. Overlapping calendar events stay readable (min width, then "+2 more").

## 6. Typical AI patterns (banned)

- Uppercase spaced eyebrow above every block; mono labels everywhere; "·"-chains; "→" in labels.
- Identical cards for everything, numbers without meaning, decorative mini charts.
- Placeholder or sample text in production views ("Sample:", "Lorem", "edited 10 min ago" on a new note).
- Hint paragraphs floating in empty space instead of a real empty state.
- Badges stating the obvious ("synced", "Connected · Claude" twice on one screen).

## 7. Fun to use (check per screen)

- In 3 seconds you know what needs you on this screen.
- Every click does what the label says; nothing is a dead end.
- The keyboard works: `/` search, `⌘K`, `Esc` closes, arrows move in lists.
- Reading the screen aloud makes sense: no contradictions, no codes, no filler.
