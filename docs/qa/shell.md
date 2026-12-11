# QA: app shell and overview dashboard

Branch `claude/qa-shell-5e85d2`, base `main` @ ccb20af. Tested 2026-12-11 on a fresh DB (`houston_qa_shell`,
`db:seed --sample`), dev server on :3221, built-in browser at 1440×900, 375×812 (mobile preset, Android UA)
and with `prefers-color-scheme: light` emulated. Nothing is fixed yet; fixes wait for approval.

Severity: **blocker** (can't use the feature) · **major** (feature misbehaves in a normal flow) ·
**minor** (edge case or keyboard/a11y path broken) · **polish** (copy, visuals, consistency).
Size: XS < 30 min · S < 2 h · M half a day · L more.

## Summary

| ID | Sev | Title |
| -- | -- | -- |
| SHELL-1 | major | ⌘K, `/` and `?` open the palette/help hidden behind the Settings modal; focus goes into the invisible palette |
| SHELL-2 | major | Switching a module on/off on the dashboard doesn't update ⌘K (Pages, settings sections, actions) until a full reload |
| SHELL-3 | major | Undo after **Done** brings the widget back as a permanent "Loading…" tile |
| SHELL-4 | minor | Arrow-key move can move a *different* widget and leave the focused one in place |
| SHELL-5 | minor | One ArrowRight step pushes the neighbour a whole row down instead of trading places |
| SHELL-6 | minor | The last layout change is lost when the page is reloaded/closed within 500 ms |
| SHELL-7 | minor | ⌘K while the shortcut overview is open: nothing visible, then an unfocused palette after Esc |
| SHELL-8 | minor | ⌘K search doesn't escape `%`/`_`: "%%" lists every event, person and reminder (cross-area) |
| SHELL-9 | minor | Five separate scroll locks on `#content`; nested overlays lose the lock, and `/projects?new=1` logs a hydration error |
| SHELL-10 | minor | 404 page is the bare Next default: no header, no way back |
| SHELL-11 | minor | At phone width L2/L3 headers drop the breadcrumb, so `/projects/1` has no link up to Projects |
| SHELL-12 | polish | Shrinking or removing widgets leaves holes in the grid (gravity is only upwards) |
| SHELL-13 | polish | Edit mode clips tiles at fixed row heights while view mode grows them, so the preview doesn't match |
| SHELL-14 | polish | Palette recents duplicate suggested actions and keep items from modules that are now off |
| SHELL-15 | polish | Copy that is wrong or odd in edit mode / not-on-dashboard page |
| SHELL-16 | polish | Shortcut overview says V is overview-only (it works everywhere); "1 results" |
| SHELL-17 | polish | Switching phone → desktop width first renders the phone layout, then flips |
| SHELL-18 | info | Spec deviations to confirm: no Assistant widget; Calendar XL has no mini week |

Counts: **0 blocker, 3 major, 8 minor, 6 polish, 1 info.**

## Fix status (approved: majors + minors)

| ID | Status | What changed |
| -- | -- | -- |
| SHELL-1 | fixed elsewhere | on `claude/cmdk-shortcuts-e252a1` (be003c3): ⌘K, `/` and `?` do nothing while another modal is open. Line numbers above refer to the old palette, which that branch rewrote (spec: docs/shortcuts.md) |
| SHELL-2 | fixed | `saveDashboardAction` calls `refresh()` when a widget was added or removed, so the (app) layout's ⌘K pages/actions follow at once |
| SHELL-3 | fixed | same refresh: Undo after Done renders the real tile |
| SHELL-4 | fixed | `nudge()` only accepts a layout where the focused widget itself moved that way; tests |
| SHELL-5 | fixed | arrow keys trade places with the nearest neighbour in that direction (free space: one column); test |
| SHELL-6 | fixed | pending change sent with `fetch(keepalive)` to `POST /api/overview/layout` when the page hides, and stashed in sessionStorage so a reload that renders before the save lands re-applies it |
| SHELL-7 | fixed elsewhere | be003c3: ⌘K with the cheat sheet open closes it and opens a focused launcher. Palette polish from SHELL-14/16 is fixed there too; the scroll lock switches to `lockContentScroll` after both branches merge |
| SHELL-8 | handed over | sent to the calendar/reminders and mail QA sessions (their files) |
| SHELL-9 | partly fixed | ref-counted `lockContentScroll()` in `src/components/ui/scroll-lock.ts`, used by the overview dialog; `#content` has `suppressHydrationWarning` (no more hydration error on `/projects?new=1`). Palette, settings modal, projects modal and connections dialog should switch to the helper in their own areas |
| SHELL-10 | fixed | `src/app/not-found.tsx` (unmatched URLs, mounts ⌘K) and `src/app/(app)/not-found.tsx` (`notFound()` inside the app) render the Shell + "Back to overview" |
| SHELL-11 | fixed | phone breadcrumb shows "‹ Parent" on L3 pages (`ui/breadcrumb.tsx`, additive) |

Verified in the browser at 1440×900 and 375×812; `pnpm lint`, `typecheck`, `test` (476 passed) and `build` pass.

---

## SHELL-1 · major · Palette and shortcut help open behind the Settings modal

**Steps:** on any page press ⌘, (Settings opens), then press ⌘K (or `/` with focus outside a field, or `?`).
**Expected:** the palette appears on top of the modal (or the shortcut is ignored while a modal is open).
**Actual:** the palette renders *behind* the Settings modal (both are `fixed z-50`, the palette comes first in the
DOM). Focus moves into the invisible palette input: typing and ↵ do nothing visible, the first Esc closes the
hidden palette. Verified with `elementFromPoint` over the palette list → it hits the Settings dialog.
(With the projects "New task" `<dialog>` the palette is also behind it; there the page is inert, so focus stays
in the dialog and ⌘K just appears to do nothing.)
**Suspected:** `src/components/shell/CommandPalette.tsx:341` and `:498` (`z-50`), global handler `:160-187`
doesn't check for an open modal.
**Fix (S):** in the global key handler, ignore ⌘K / `/` / `?` while another modal is open
(`document.querySelector("dialog[open], [aria-modal=true]")` that isn't the palette), *or* raise the palette and
help to `z-[60]`. Ignoring is safer (native `<dialog>` top layer can't be beaten with z-index).

## SHELL-2 · major · ⌘K keeps showing a module that was just switched off (and vice versa)

**Steps:** remove Mail on the phone layout and on the desktop layout (edit mode, ×, Done). Without reloading
press ⌘K and type "mail".
**Expected:** no Mail page, no Settings › Mail, no "Compose mail" / "Mail settings" (VITA-132: inactive module
is hidden from ⌘K).
**Actual:** Pages › Mail, all Settings › Mail rows and both Mail actions are still listed; choosing Mail lands
on "Mail is not on your dashboard". The empty palette still suggests "Compose mail". Only remote search (`/api/search`)
is correct. After a full reload it is right. Same the other way: a widget added back doesn't show its page in ⌘K
until reload.
**Cause:** `src/app/(app)/layout.tsx:12-18` computes `pages` from `getActiveModules()`; the dashboard saves via
`saveDashboardAction` (no `refresh()`) and leaves edit mode with `router.replace("/")`, a soft navigation that
keeps the layout's RSC payload.
**Fix (S):** call `refresh()` from `next/cache` at the end of `saveDashboardAction`
(`src/components/overview/actions.ts:9`), as `setDeviceAction` already does, or `router.refresh()` after
`flush()` in `leave()`. Check the settings modal's module sections refresh the same way.

## SHELL-3 · major · Undo after Done leaves a "Loading…" tile

**Steps:** edit mode → remove Notes (×) → click **Done** → click **Undo** in the toast (still visible for 7 s).
**Expected:** Notes comes back with its content.
**Actual:** the tile shows "NOTES · Loading…" and stays like that until the 60 s auto-refresh or a reload. The
layout itself is saved correctly.
**Cause:** in view mode `tiles` only contains widgets of the server-rendered layout and `variants` is null, so
`nodeFor()` falls back to `<Pending>` (`src/components/overview/Dashboard.tsx:584-588`, `ToastBar onUndo` `:766`).
**Fix (S):** after a commit outside edit mode, `router.refresh()` once the save is done; or clear the undo toast
when leaving edit mode. Fixing SHELL-2 with `refresh()` in the save action fixes this too.

## SHELL-4 · minor · Arrow key moves the wrong widget

**Steps:** default desktop layout, edit mode, Tab to "News & urgent", press ↓.
**Expected:** News moves down a row, or the live region says it can't move that way.
**Actual:** News stays; **Calendar** shifts one column right; the live region says "News & urgent moved to column 1,
row 1." Reproduced in the browser on Reading and in a script against `grid.ts` (`nudge(L, "news", 0, 1)` →
calendar x 6→7, news unchanged).
**Cause:** `nudge()` returns the first `moveTo()` result that changes *anything*
(`src/components/overview/grid.ts:225-243`); gravity puts the moved widget back while another one shifts.
**Fix (S):** in `nudge`, accept a step only if the moved widget's own `x`/`y` changed; add a test in
`grid.test.ts`.

## SHELL-5 · minor · One step right reshuffles the row

**Steps:** default layout, edit mode, focus Reading (x 0, w 3), press →.
**Expected (docs/dashboard-layout.md):** the widget it lands on trades places or slides into free space in its row.
**Actual:** Reading moves to x 1, Reminders is pushed down a whole row, and Mail/Notes move a row further down.
Pressing ↓ on Reading afterwards jumps it below Mail (row 18).
**Suspected:** keyboard path uses `moveTo` with a 1-column overlap (`grid.ts:164`, `makeRoom` `:127`).
**Fix (M):** for keyboard moves, step to the next slot (swap with the neighbour in that direction, or jump to
the neighbour's x) instead of a 1-cell overlap. Can be done together with SHELL-4.

## SHELL-6 · minor · Last change lost on quick reload

**Steps:** edit mode, Shift+→ on a tile, reload within ~0.5 s.
**Expected:** the change is saved (no Save button exists, so users expect autosave).
**Actual:** after reload the tile is back at its old size.
**Cause:** the flush on `visibilitychange` / unmount calls a server action that is aborted by the unload
(`Dashboard.tsx:203-210`).
**Fix (M):** on `pagehide`, send the pending layout with `navigator.sendBeacon` to a small POST route (or
`fetch(..., { keepalive: true })`); or warn with `beforeunload` while `unsaved`.

## SHELL-7 · minor · ⌘K while the shortcut overview is open

**Steps:** press `?` (shortcut overview), then ⌘K, then Esc.
**Expected:** ⌘K closes the overview and opens a focused palette.
**Actual:** ⌘K does nothing visible (help is rendered instead of the palette while `help` is true); Esc closes
the help and the palette appears, but the input has no focus (`document.activeElement` = body), so typing does nothing.
**Cause:** `CommandPalette.tsx:326` returns `ShortcutHelp` first; the focus effect (`:198-202`) ran while the input
wasn't mounted.
**Fix (S):** in the ⌘K branch `setHelp(false)` before `show()`; make the focus effect depend on `[open, help]`.

## SHELL-8 · minor · LIKE wildcards in ⌘K search (cross-area)

**Steps:** ⌘K, type `%%` (or `__`, `a%`).
**Expected:** no matches (or literal matches).
**Actual:** 20 results: every event, every person (mail), reminders. Projects, reading, notes and news escape
correctly.
**Where:** `src/server/calendar/events.ts:151` and `:639`, `src/server/mail/conversations.ts:60` (and `:185`, `:254`),
`src/server/reminders/service.ts:343`. Also `''` or `\\` return 10 mail/notes rows via the tsquery path
(`src/server/mail/list.ts:71`, `src/server/notes/service.ts:155-160`).
**Fix (S):** use the existing `likeEsc` pattern (`src/server/mail/list.ts:59`) in those places; owners: calendar,
mail, reminders sessions.

## SHELL-9 · minor · Scroll locks fight each other; hydration error on /projects?new=1

**Steps A:** open `/projects?new=1` (dialog open on load). Console: "A tree hydrated but some attributes … didn't
match … `#content` style overflow hidden"; Next's dev badge shows "1 Issue".
**Steps B:** with an overlay open, open another one (e.g. palette while the projects dialog is open), close the
first one: `#content` is scrollable again while the palette is still open.
**Cause:** five copies of "save overflow, set hidden, restore" on `#content`: `CommandPalette.tsx:471`,
`settings/SettingsModal.tsx:177`, `projects/Modal.tsx:29`, `connections/Dialog.tsx:15`, `overview/Dialog.tsx:27`.
The projects modal locks before the Shell's boundary hydrates.
**Fix (M):** one ref-counted `lockContentScroll()` in `src/components/ui/` (add, don't change APIs) used by all
overlays, applied in an effect after hydration; or put `suppressHydrationWarning` on `#content`.

## SHELL-10 · minor · Bare 404 page

**Steps:** open `/nonexistent` or `/not-on-dashboard/xyz`.
**Expected:** VITA-118: header always visible; a short sentence + one action.
**Actual:** Next's default black "404 | This page could not be found." No header, no link back.
**Fix (S):** add `src/app/(app)/not-found.tsx` rendering `Shell` + a card with "Back to overview".

## SHELL-11 · minor · No way up on phone L2/L3 pages

**Steps:** 375 px, open `/projects/1`.
**Expected:** VITA-92: breadcrumb parts are links up; header may wrap on phones.
**Actual:** the breadcrumb is hidden below `md`; only the CC mark (→ Overview) is visible. There is no link to
`/projects` except the browser back button.
**Suspected:** `src/components/ui/breadcrumb.tsx` (hidden crumbs at `<md`).
**Fix (S):** on phones show a compact back link to the parent crumb ("‹ Projects") next to the mark.

## SHELL-12 · polish · Holes in the grid

Shrinking a tile (drag or Shift+←) or removing one leaves empty columns; nothing moves left, so after a few edits
the overview has gaps (screenshot: News 4 cols with 3 empty columns next to it). Documented behaviour
("gravity pulls everything up"), but it looks broken. **Fix (M):** a "Tidy up" button in the edit bar that
re-packs in reading order, or let the right neighbour in the same row slide left on shrink/remove.

## SHELL-13 · polish · Edit preview ≠ view mode

Edit mode uses fixed 48 px rows and clips content (`overflow-hidden`); view mode lets rows grow. Example: Notes L
at 6×5 is 304 px in edit mode, 542 px after Done, and the Projects tile in the same row stretches with it.
**Fix (S–M):** show a fade + "more content" hint on clipped tiles in edit mode, or size the edit grid rows to the
measured view-mode height.

## SHELL-14 · polish · Palette recents

- After using "New task", the empty palette shows "New task" twice (Recent and Actions).
- Recents survive a module being switched off (a mail thread in Recent leads to "not on your dashboard").
**Fix (XS):** filter suggested actions already in recents; filter recents by `activeModules` (store `module` on the item).

## SHELL-15 · polish · Copy

- Tray when full: "Remove one with × to switch its module off." Removing on one layout doesn't switch it off while
  the other layout has it (the toast says so correctly).
- Tray / not-on-dashboard: "Switches on: Nothing else, analytics only." reads oddly → "Analytics only, switches
  nothing on."
- Tray card for a widget that's on the other layout still says "Switches on: …" though the module is already on.
- `/not-on-dashboard/mail` says "Needs a connected mailbox" even when mailboxes exist (static `needs` text).

## SHELL-16 · polish · Shortcut overview and status text

- `?` overview: "V – Voice briefing (overview)", but `VoiceButton` is in the Shell, so V works on every page.
- The palette's live region says "1 results" (`CommandPalette.tsx:405`).
- "Keyboard shortcuts" is a suggested action on phones, where it's useless.

## SHELL-17 · polish · Layout flash when crossing the phone breakpoint

With the `cc-device=phone` cookie from a narrow window, the first render at desktop width shows the phone list,
then `setDeviceAction` + refresh swaps to the desktop grid. **Fix (M):** decide the device on the client before
first paint (render both, hide with CSS until the cookie is synced), or accept.

## SHELL-18 · info · Spec deviations to confirm

- VITA-132/105 default layout includes an **Assistant** widget (S); there is none (no `src/widgets/assistant.tsx`).
- VITA-132: Calendar XL = "+ mini week"; XL shows a "Today" list instead.
- Design `Main.dc.html` shows a ring for weekly progress on Projects; the app uses a bar (changed in VITA-141?).

---

## Cross-area findings (not fixed here; for the owning sessions)

- **projects:** `/projects?new=1` (also ⌘K "New task"): Esc doesn't close the New task dialog right after load
  (focus is in the title input); Cancel works.
- **projects / all pages:** `<title>` is "Command Center" on `/projects` but "Calendar" on `/calendar`; titles are inconsistent.
- **reminders widget L:** list order 19:00, 20:30, 17:00, 15:00, 15:00 (upcoming then past?), only one past item is dimmed.
- **notes search:** subtitle repeats words ("… Thesis Portfolio construction Thesis · Sourcing").
- **notes:** dev log repeats "Package pdfjs-dist can't be external" on every compile.
- **search:** see SHELL-8 (calendar, mail, reminders).

## Checked and working

- Shell: one screen tall, only `#content` scrolls (doc height = viewport, 1440×900 and 375×812); header never
  scrolls; skip link; Tab order header → headline links → pen; focus ring 2 px accent on links/buttons; dark only,
  unaffected by `prefers-color-scheme: light`; no horizontal overflow at 375 px.
- ⌘K: opens with ⌘K, `/`, header button (desktop field and phone icon); dims the page and locks scroll; Esc closes;
  ↑↓/↵ work; ⌘↵ path present; empty state = recents + 4 suggested actions + Keyboard shortcuts; "Searching…" then
  results; highlight of matched letters; two-line rows. Searches tried in every provider: news ("coolify"),
  projects/tasks ("request tracker", "thesis"), calendar ("crossfit"), mail people + threads ("anna", "thesis"),
  reading ("sample"), assistant ("mcp"), notes ("hamburg"), reminders ("water"), sources ("rss"). Every action's
  route returns 200 and every `settings:` target exists in `SETTINGS_SECTIONS`. Opening an event result lands on
  `/calendar?date=…&event=…` with the event panel open.
- Overview: greeting + headline phrases match the tile badges; every widget renders at S/M/L/XL widths it supports
  (checked at 3, 4, 6, 12 columns); 60 s refresh is wired.
- Edit mode: pen button, `E`, `/?edit=1`, Esc/Done leave; mouse drag to move (Reading onto Calendar's place);
  drag right edge to resize (Calendar L → M content switches live); × remove with toast + Undo (in edit mode);
  "It stays on your phone layout" message; tray lists missing widgets and adds into the first free spot with focus;
  Reset with confirm dialog + Undo; autosave "Saved" indicator; layout persists after reload; Shift+arrows resize
  with announcements and limits; Delete removes.
- Phone (375 px, mobile UA): one column, phone layout edited separately, ↑/↓ reorder with announcement, handle drag,
  × remove with correct message.
- Module on/off: removing Mail from both layouts → headline drops mail, `/mail` redirects to
  `/not-on-dashboard/mail`, `/api/search` drops mail results, Settings › Dashboard and modules shows Mail state;
  "Add to dashboard" → `/?edit=1&add=mail` places and focuses it. `/not-on-dashboard/news` (active) redirects to
  `/news`; unknown module → 404.

## Not tested / limits

- Real touch drag on a phone (only emulated mobile UA with mouse events); long phone drags with autoscroll were
  only tried briefly.
- Voice briefing (V / mic): not triggered, it calls Claude/TTS.
- MCP dashboard tools: the connected `command-center` MCP points at the user's real instance, so not used.
- `prefers-reduced-motion`: only read in code (transitions are disabled via `motion-reduce:`), not emulated.
- Worker not started (not needed for shell/overview).
