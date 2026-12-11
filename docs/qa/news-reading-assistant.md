# QA: News, Reading, Assistant

Branch `claude/qa-news-76baab` (on main `ccb20af`). Tested on 2026-12-11 in the in-app browser at 1280×900 and 375×812, with
its own DB `houston_qa_news`, the dev server on :3225 and this worktree's worker. No Anthropic or OpenAI key was set, so
every "no key" path was tested and no real AI call was made.

Severity: **blocker** (unusable) · **major** (main flow broken or misleading) · **minor** (works, but wrong or confusing) · **polish**.
Fix size: XS < 15 min · S < 1 h · M < half a day.

## Status

**Fixed on this branch** (approved: major + minor): NEWS-1, NEWS-2, NEWS-3, NEWS-5, NEWS-6, NEWS-7, READ-1, READ-2,
READ-3, ASST-1. Each one was checked again in the browser; lint, typecheck, test and build pass.
Open: all polish items and X-1 / X-3.

- READ-1: `pnpm setup:env` now writes `S3_BUCKET=<DB_NAME with - instead of _>`. **Existing worktrees keep
  `S3_BUCKET=houston` in their `.env` until someone changes that line.**
- READ-3: also gives the "add by URL" field an accessible name (part of READ-4).

## Summary

| Severity | Count | IDs |
| -- | -- | -- |
| blocker | 0 | (X-1 is a blocker for parallel dev, outside these modules) |
| major | 3 | NEWS-1, NEWS-2, READ-1 (dev only) |
| minor | 7 | NEWS-3, NEWS-5, NEWS-6, NEWS-7, READ-2, READ-3, ASST-1 |
| polish | 12 | NEWS-4, NEWS-8 – NEWS-13, READ-4, READ-5, ASST-2 – ASST-4 |

## News

### NEWS-1 · major · "Re-score" shows "undefined re-scored" without an API key
- Steps: no Anthropic key → News → click **Re-score**.
- Expected: a clear message, e.g. "No API key: rules re-applied to stored scores". Or the button is disabled with a hint.
- Actual: the button reads **"undefined re-scored"** for 5 s. The server's note is dropped.
- Cause: `rescoreRecent()` returns `{ method: "reweighted", note }` without `rescored` when there is no key
  (`src/server/news/scoring.ts:338-341`). `RescoreButton` prints `${r.rescored} re-scored`
  (`src/components/news/RefreshButton.tsx:60`), and `rescoreAction` doesn't pass `note` on (`src/app/(app)/news/actions.ts:70`).
- Fix (S): return `rescored: 0` plus `note`, pass `note` through the action and show it ("Rules re-applied, no API key").
  Change the tooltip to say that no AI is used without a key.

### NEWS-2 · major · Editing a rule that was just added fails on the next save
- Steps: Settings › News and urgency → **+ Add boost**, name "QA boost", keyword "qa-zzz" → ⌘S ("Saved") → change its
  strength to High → ⌘S.
- Expected: saved.
- Actual: the footer shows *"QA boost: There is already a rule named "QA boost"."*, and **Try again** fails the same way.
  The DB still has weight 1.5. The only way out is to close and reopen the modal.
- Cause: `persist()` keeps the drafts as they were (`src/components/news/settings/NewsRulesForm.tsx:115-117`). New rules
  never get their DB `id`, so the next save inserts them again and hits the unique name check. The same happens on a
  second save after any other edit (prompt, threshold), as long as the new rule is still in the draft.
- Fix (S): have `saveRuleSet` / `saveNewsRulesAction` return the saved rules with ids, and rebuild `base` and `rules` from
  that result (or remount the form with fresh server props after a save).

### NEWS-3 · minor · Page doesn't say that scoring is off when there are urgent items
- Steps: no key, sample data (3 urgent sample items) → News.
- Expected: a visible "AI scoring is off. Add API key" line, because 300 new items stay unscored.
- Actual: the hint only appears in the urgent card's empty state (`src/app/(app)/news/page.tsx:121-141`). With urgent items
  present (sample data, or a key removed later), nothing on the page says that new items aren't scored.
  The feed shows no "not scored" state either.
- Fix (S): when `!scoring.enabled`, show the "Scoring is off · Add API key" line under the urgent card's description
  every time, not only in the empty state. Optionally show "N waiting to be scored" when the budget is used up.

### NEWS-4 · polish · Re-score button's accessible name is its tooltip
- `title` on `PillButton` becomes the name ("Apply the current prompt, rules and threshold to the last 24 hours"), so screen
  readers and voice control don't hear "Re-score" (`RefreshButton.tsx:55`). Fix (XS): `aria-describedby` or an
  `aria-label` that starts with "Re-score".

### NEWS-5 · minor · Make task: "Open task" opens the project, and tasks can be created twice
- Steps: Urgent row → Make task → Create task → **Open task**.
- Actual: opens `/projects/{id}`, not the task. Making a task from the same item again creates a second task, with no sign
  on the row that a task already exists.
- Code: `src/components/news/UrgentList.tsx:181`.
- Fix (S): link to the task's deep link (the task panel URL the projects module uses). Show "Task linked" on the row
  (`linked.tasks` is already loaded for `?item=`), or ask before creating a second one.

### NEWS-6 · minor · Linked item card (from ⌘K, `?item=`) has no actions
- Steps: ⌘K → search "security" → pick a news result → `/news?item=7`.
- Actual: the card shows title, summary and score, but no Make task / Dismiss / Save to Reading. An unknown id
  (`?item=999999`) shows nothing and gives no message.
- Code: `src/app/(app)/news/page.tsx:71-104`.
- Fix (M): reuse the urgent row actions (and Save to Reading for reading candidates) in the linked card. Show "This item
  no longer exists" (items are deleted after 30 days) for unknown ids.

### NEWS-7 · minor · "Saved to Reading" can't be opened
- After saving an arXiv item, the button turns into a dead "Saved to Reading" label. The server returns
  `link: /reading?book=…` (`queries.ts:296`), but the feed throws it away.
- Fix (S): make the saved state a link to `/reading?book={id}` (`src/components/news/Feed.tsx:161-180`).

### NEWS-8 · polish · Summary repeats the title
- Tagesschau video items have the same text as title and summary, so the row shows it twice.
- Fix (XS): in `toFeedRow` (`src/app/(app)/news/format.ts:61`), drop the summary when it equals the title (trimmed,
  case-insensitive).

### NEWS-9 · polish · Add feed error leaks parser internals and stays after a delete
- Adding `https://example.com/` shows *"…isn't a readable RSS or Atom feed (Not a valid RSS or Atom feed (Unquoted
  attribute value Line: 0 Column: 27 Char: e))."*
- After the "already a source" error, deleting that source leaves the stale error in the open form.
- Fix (XS): show only the first sentence (keep the detail in a `title` or the log). Clear `error` when the source list changes.

### NEWS-10 · polish · Preview offers "Score again with AI" without a key
- The button is shown when there is no key and only fails after a click. Its "(N of budget)" count ignores the 200-item
  cap in `testUrgencySettings`.
- Code: `NewsRulesForm.tsx:385-392`. Fix (XS): pass `status.enabled` in and show "Needs an API key" with the settings link
  instead. Use `Math.min(budgetLeft, 200, …)`.

### NEWS-11 · polish · "+ Add boost / + Add mute" doesn't focus the new rule
- The new row appears at the end of a scrolling list with no focus. Keyboard users have to tab through every rule.
  Fix (XS): autofocus the new rule's name input and scroll it into view.

### NEWS-12 · polish · Sources can only be paused or deleted
- Category and interval can't be changed in the UI (MCP `update_source` can). Fix (M): inline selects on the row, or an
  edit state like the add form (`src/components/news/settings/SourcesCard.tsx`).

### NEWS-13 · polish · MCP `rescore_news` activity says "re-scored by Claude" without a key
- `src/mcp/tools/news.ts:448`. Fix (XS): base the wording on `method` ("rules re-applied" vs "re-scored by Claude").

## Reading

### READ-1 · major (local dev only) · Worktrees share one storage bucket, so book files collide
- Steps: two worktrees (each with its own `DB_NAME`) both save or upload a book. Both get book id 2, 3, ….
- Actual: both write `books/{id}/…` into the same bucket `houston`. Here, News › Save to Reading created book 2, and the
  worker failed with `processing book 2 failed: aborted`. `GetObject` on `books/2/original.pdf` reset the connection
  (`ECONNRESET`), while `books/2/cover.webp` and `pages.jsonl` from another session's book 2 were already there.
  **Deleting a book in one worktree runs `deletePrefix("books/{id}/")` and wipes another worktree's files.**
- Check: after setting `S3_BUCKET=houston-qa-news` in this worktree's `.env`, Save to Reading → processing → reader all
  worked (8 pages, text ready, cover). Put/copy/delete on RustFS work on their own.
- Cause: `scripts/setup-env.mjs` sets the database per `DB_NAME` but leaves `S3_BUCKET=houston` for everyone.
- Fix (XS, shared script): derive `S3_BUCKET` from `DB_NAME` in `setup-env.mjs` (`houston_qa_news` → `houston-qa-news`,
  bucket names allow no `_`), and add a line to CLAUDE.md. Other QA sessions that tested Reading may have mixed files too.
  Production isn't affected (one instance, one bucket).

### READ-2 · minor · "Add by URL" is hidden
- **+ Upload PDF** opens the OS file picker straight away. The "Add a PDF" modal (drop zone + "Or add by URL (e.g.
  arXiv)") only opens through ⌘K (`/reading?upload=1`) or after a failed upload.
- Code: `src/components/reading/UploadButton.tsx:83-85`. Fix (S): the button opens the modal, and the drop zone inside it
  opens the file picker.

### READ-3 · minor · Reader is unreadable at phone width
- At 375 px the page renders fit-to-width with about 5 px text. Zoom −/+ are hidden on phones (`hideOnPhone` in
  `Reader.tsx`), so the only way to read is browser pinch-zoom of the whole page.
- Fix (M): keep the zoom buttons on phones and let the page scroll sideways inside the reader at higher zoom.

### READ-4 · polish · Unlabelled inputs
- The "add by URL" input's only name is its placeholder (`UploadButton.tsx`). The goal's "Pages per week" number input
  has no accessible name: the a11y tree reads its value ("20"). The visible label isn't linked to it (`GoalCard.tsx`).
  Fix (XS): `aria-label`, or wrap them in `Field`.

### READ-5 · polish · Reading server actions skip `requireModule("reading")`
- `src/app/(app)/reading/actions.ts` runs writes without the module guard that the News actions use. Fix (XS): add it to `run()`.

## Assistant

### ASST-1 · minor · Voice "▶ Preview" stays on "Stop" after an error
- Steps: no key → Settings › Voice briefing → **▶ Preview**.
- Actual: the error ("No Anthropic API key yet…") shows correctly, but the button stays **Stop** until it's clicked.
- Code: `src/components/assistant/VoiceSettingsForm.tsx:92-94` only treats `idle` as stopped. Fix (XS): treat `error`
  like `idle` for the label and the click.

### ASST-2 · polish · Voice key hint isn't a link, and the section name is spelled two ways
- The section text "Needs the Anthropic API key (Settings › Email and API keys)" is plain text. The toast says
  "Settings › Email & API keys". Fix (XS): use `SettingsLink to="email.anthropic"` and one spelling (the nav says
  "Email and API keys").

### ASST-3 · polish · ⌘K still uses the old urgency wording
- `src/lib/search/assistant.ts`: the static result is called "Urgency engine". Rules show as "Urgency rule · ×1.5" (raw
  weight), and mute rules show as "×1" like boosts. Fix (XS): "News rules", and "Boost · Normal" / "Mute" via
  `strengthFor()`, with group "News".
- `scripts/check-edges.mjs:26` still lists `/assistant` (now a redirect). Harmless, but it can go.

### ASST-4 · polish · `get_assistant_stats.itemsScoredToday` counts rows, not model scores
- It returned 5 while scoring was off (`usedToday` 0): it counts every `item_scores` row created today, including sample
  and muted rows (`src/server/assistant/stats.ts:15`). `activeRules` also counts mute rules.
- Fix (XS): use `scoringStatus().usedToday`. Split `activeRules` into boost and mute counts, or rename the field.

## Outside these modules (cross-area)

- **X-1 · blocker for parallel dev · Postgres runs out of connections.** `max_connections` is 100. Every dev server and
  worker holds a postgres-js pool of `max: 10` with no `idle_timeout` (`src/db/index.ts:17`), so about 10 processes
  (6 QA sessions × web+worker, plus a stale `reminders-ux-2` dev server) fill it. After that every new process gets
  *"sorry, too many clients already"*. Fix (XS, shared): `idle_timeout: 20` and a smaller dev pool (e.g. `max: 5`), or
  raise `max_connections` in `docker-compose.dev.yml`. I stopped my own worker for a few minutes to get unblocked.
- **X-2 = READ-1** (shared bucket in `setup-env.mjs`).
- **X-3 · polish · notes:** the dev server log repeats *"Package pdfjs-dist can't be external … pdf.worker.min.mjs"* for
  `./src/components/notes` dozens of times.

## What works
- **News page:** status line, urgent card (sorted by score, rule and reason shown), Dismiss with instant hide and Undo,
  Make task dialog (title, project or inbox), category chips with `?cat=` state, empty state, day groups, feed scroll
  with Load more and infinite scroll (30 → 90 rows, no duplicates), Fetch now (spinner, result flash), Today by source
  with Quiet sources, Edit rules deep link, Sample data chip.
- **Worker:** fetched 6 sources (303 items), per-source intervals, disabled-scoring log line, no errors.
- **Save to Reading** (arXiv) downloads the PDF, dedups by URL, and the worker extracts metadata, text, outline and cover.
- **Settings › News:** boost/mute toggle, strengths, category/source scope, on/off, delete, AI scoring card says "Off"
  with an Add API key link, threshold slider, model, daily budget, notify mode, Preview on 24 h (counts, now-vs-new,
  top 5, no AI call), deep links `news.rules`, `news.preview`, `news.sources`.
- **Sources:** add (validates by fetching), duplicate check, pause/resume, delete with confirm.
- **Reading:** reader (pdf.js, text layer), arrow keys, page input, position saved line, 20 s page-view counting, highlight
  save and list, pin (one at a time, summary line updates), goal by date, week and month with validation, 28-day heatmap,
  library with progress, book dialog (edit title/author, Use page 1, Generate cover, Delete with confirm), add by URL with
  clear errors ("Invalid URL", "This file is not a PDF."), upload API (valid PDF → 201, non-PDF → "This file is not a PDF.").
- **Assistant:** `/assistant` and `/assistant#urgency` redirect to the right settings rows. The voice button and `V` show
  "No Anthropic API key yet… Open settings". Voice settings render (prompt, categories greyed when the widget is off,
  engines). MCP: `get_overview`, `get_assistant_stats`, `get_urgency_settings`, `rescore_news` and `get_briefing_text`
  respond, the last with a clear no-key error. No leftover imports of the removed assistant urgency files.
- **Phone width:** no horizontal scroll on News or Reading. Urgent actions wrap under the text.
- **Keyboard:** ⌘K, `V`, Escape closes dialogs, ⌘S saves settings, arrows turn pages, global focus ring.

## Not tested
- Real AI scoring, the Claude cover, a spoken briefing and OpenAI TTS: no key, by instruction.
- Urgent-news push and digest: owned by the calendar/reminders/notifications QA session.
- Large uploads (150 MB) and the native file picker (the browser pane can't drive it; tested the upload API with curl).
- Light mode: the app is dark-only (no `prefers-color-scheme` styles), so there's nothing to compare.
- MCP from Claude Desktop (tested over HTTP JSON-RPC against :3225 only).
