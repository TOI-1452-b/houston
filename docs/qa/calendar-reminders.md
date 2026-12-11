# QA: Calendar, Reminders, Notifications

Branch `claude/qa-calendar-73510e`. Tested on 2026-12-11 against main `ccb20af`.

**Setup**
- DB `houston_qa_cal` with `pnpm db:seed --sample`.
- Dev server on :3223 and `pnpm worker`, both with this worktree's `.env`.
- Built-in browser at 1440×900 and 375×812.
- Email went only to a local SMTP sink on 127.0.0.1:2526 (test double).
- The local test account was created through `/setup` with the seed's `admin/admin` setup login.

A parallel read-only code audit covered parser, scheduler and time-zone logic. Findings marked "code" were confirmed by reading the code or by running the pure function, not by clicking.

Severity: blocker / major / minor / polish. Size: S < 1 h, M ≈ half a day, L > 1 day.

## Summary

| Severity | Calendar | Reminders | Notifications | Total |
| -- | -- | -- | -- | -- |
| blocker | 0 | 0 | 0 | 0 |
| major | 3 | 4 | 1 | 8 |
| minor | 3 | 8 | 2 | 13 |
| polish | 6 | 2 | 3 | 11 |

**Top 5**
1. REM-3: advance alerts on repeating reminders fire only for the first occurrence. This breaks the VITA-136 acceptance criterion.
2. CAL-1: the all-day form treats the End date as exclusive. Picking 12–14 Dec saves 12–13 Dec.
3. REM-1 and REM-2: quick add turns "every 2 weeks on tuesday" into Saturdays, and "last friday of every month" into "the 12th".
4. NOTIF-1: during setup, reminder emails go to the temporary `admin@bootstrap.invalid` user.
5. CAL-2: yesterday's all-day events count as "today" in the widget, the digest and `list_events`.

---

## Fixes (approved: all major)

All eight major findings are fixed on this branch. Lint, typecheck, test (479 passed) and build pass.

| ID | Change | Checked |
| -- | -- | -- |
| CAL-1 | `EventPanel.tsx`: the all-day End field shows the last day (inclusive). Submit adds one day, and a last day before the first day is an error. | Browser: created 14–16 Dec, which shows on three days and is stored as 14–17 exclusive. Edit shows 14–16, and saving keeps it. |
| CAL-2 | `events.ts`: `getRange` filters all-day occurrences by local date, which covers the digest and `list_events`. `getSummary.today` does the same. | With an extra 10 Dec all-day event, the digest preview on 11 Dec still says 4 events. |
| CAL-3 | MCP `update_event` gets a new `occurrence_start`. Without it, a new start on a series changes only the time of day, and the series keeps its dates. An end-only change keeps the series start. | Typecheck. Code path reviewed. |
| REM-1 | `parse.ts`: "every N weeks on <day>(, and <day>)" sets BYDAY and starts on the first such day. | New test in `lib.test.ts`. |
| REM-2 | `parse.ts`: "(on the) last/1st–4th <day> of every month" and "every month on the 2nd tuesday" produce `BYDAY=-1FR` / `2TU`. | New test. |
| REM-4 | `parse.ts`: a bare hour or `h:mm` right after tomorrow/today/tonight/day after tomorrow/a weekday is the time. Numbers followed by units ("2 days before", "3 times") are left alone. "tonight at 8" now means 20:00 (part of REM-5). | New test, plus all earlier phrases re-run unchanged. |
| REM-3 | `schedule.ts` has a new `nextOccurrenceAlerts`, and the scheduler (`service.ts`) also queues the advance alerts of the next occurrence. They use the same key as after the auto-advance, so each is sent once. | New multi-week simulation test in `schedule.test.ts`: 08:50 and 09:00 fire on every Monday. |
| NOTIF-1 | `notify/prefs.ts` `getRecipientEmail` falls back to `getOwner()` (never the bootstrap `admin`) instead of the oldest user. | Resolves to the owner's address. |

Not done (minor and polish, not approved yet): everything else below. REM-5 is only partly done: "tonight" now maps to pm, but a past "today" time is still created overdue.

## Calendar

### CAL-1 · major · **FIXED** · The all-day End date is exclusive in the form
- **Steps:**
  1. Open New event, tick All day.
  2. Set Start 12.12. and End 14.12., then Create.
  3. Open the event and click Edit.
- **Expected:** The event covers 12, 13 and 14 Dec, like Google or Apple Calendar.
- **Actual:**
  - The event covers only 12 and 13 Dec. The DB has `ends_at = 14 Dec 00:00Z`, and the panel says "2 days".
  - The edit form shows End 14.12. A one-day event opens with End = the next day.
  - Start = End is quietly turned into a one-day event, so the meaning of End changes depending on the input.
- **Where:** `src/components/calendar/EventPanel.tsx:381` (initial end), `:396-399` (submit) and `:450` (input).
- **Fix:** Show `end − 1 day` in the input for all-day events, and add one day on submit. Drop the `eIso <= sIso` special case. **S**

### CAL-2 · major · **FIXED** · Yesterday's all-day events count as "today" (code)
- **Steps:**
  1. In Europe/Berlin, have an all-day event on 10 Dec.
  2. On 11 Dec, look at the overview Calendar widget (XL "Today" list), the morning digest count, or MCP `list_events` for today.
- **Expected:** The event isn't listed.
- **Actual:** It is listed or counted. All-day events are stored as UTC midnight with an exclusive end. Berlin's day starts at 23:00Z the day before, so the instant-overlap check matches yesterday's event.
- **Where:** `src/server/calendar/events.ts:521` (`getSummary.today`), `src/server/notify/digest.ts:37-39`, and `getRange`, which is used by `list_events`.
- **Fix:** For all-day occurrences, compare dates (`start.slice(0,10) <= ymd < end.slice(0,10)`), as `MonthGrid.tsx:62` already does. One helper in `getRange` or `getSummary` covers all three. **S–M**

### CAL-3 · major · **FIXED** · MCP `update_event` on a series moves the series start (code)
- **Steps:** Through MCP, call `update_event` on a recurring event, for example "move next week's standup to 10:00".
- **Expected:** One occurrence changes, or the time of day changes for the whole series.
- **Actual:** No `occurrenceStart` is passed, so the master's `startsAt` is set to that date. Every earlier occurrence disappears.
- **Where:** `src/mcp/tools/calendar.ts` (update_event handler, around line 300) and `src/server/calendar/events.ts:370`.
- **Fix:** Accept an `occurrence_start` argument. Without it, keep the master's date and apply only the change in time of day. **M**

### CAL-4 · minor · MCP `create_event` all-day with end = start fails (code)
- **Repro:** `create_event {start:"2026-12-24", end:"2026-12-24", all_day:true}` returns "End must be after start."
- **Where:** `src/server/calendar/events.ts:300` and `src/mcp/tools/calendar.ts:239`.
- **Fix:** When `all_day` is set, treat a date-only end as inclusive (+1 day). Use the same rule as CAL-1. **S**

### CAL-5 · minor · "Changes apply to the whole series" shows for a single edited occurrence (code)
- **Why:** `getEvent` sets `recurring` for exception rows (`masterId`), but `updateEvent` only changes the exception.
- **Where:** `EventPanel.tsx:486` and `events.ts:256`.
- **Fix:** Add an `isException` flag and show "Changes apply to this occurrence only". **S**

### CAL-6 · minor · No repeat option when creating or editing an event in the UI
- **Steps:** Open New event or Edit.
- **Expected:** A repeat picker, like the one in Reminders.
- **Actual:** There is no repeat field. A repeating event can only come from a provider or MCP. VITA-119 requires recurrence to be stored and expanded; it doesn't explicitly ask for a UI to create it.
- **Fix:** Reuse the reminders repeat picker (`src/components/reminders/fields.tsx`) and send `rrule`. **M**

### CAL-7 · polish · The repeat rule shows raw RRULE codes
- **Actual:** The event panel shows "Repeats weekly on MO, TU, WE, TH, FR".
- **Where:** `EventPanel.tsx:167` (`humanRule`).
- **Fix:** Use the reminders `describeRRule` to get text like "Every weekday" or "Every Mon, Wed". **S**

### CAL-8 · polish · The event panel shifts after it opens
- **Actual:** Attendees and "Your response" load after the panel opens and push Edit/Delete down about 90 px. A quick click on Edit hits empty space.
- **Fix:** Reserve space with a skeleton, or render the action row above the async part. **S**

### CAL-9 · polish · "Events today" counts differ
- **Actual:** The calendar header says "3 events today", which excludes all-day events (`events.ts:560`). The digest and preview say "Today: 4 events", which includes the all-day "School holiday".
- **Fix:** Pick one rule. Suggested: count all-day too, or say "3 timed events". **S**

### CAL-10 · polish · Task chips overlap events and the hour label
- **Actual:**
  - In week and day view, the "Draft fund thesis" task chip at 18:00 covers the CrossFit title and the "18:00" hour label.
  - On a phone, the now badge also hides that label.
- **Where:** `src/components/calendar/TimeGrid.tsx` (task row overlay).
- **Fix:** Offset task chips into the left gutter of the column, or add an event's top padding when one starts at the same time. **S–M**

### CAL-11 · polish · Form fields have no accessible names
- **Actual:** The All day checkbox reads as "on". Location, Attendees and Notes are unnamed textboxes, because the `Field` label isn't associated with its input.
- **Where:** `EventPanel.tsx` (`Field` and the checkbox at :431).
- **Fix:** Wrap the input in the label or use `htmlFor`/`id`. **S**

### CAL-12 · polish · The "End must be after start" error stays after the times are fixed
- **Fix:** Clear `error` when start or end changes. **S**

**Pre-existing and already known (not counted):**
- A multi-day all-day event repeats in every day column instead of showing as one spanning bar.
- After you change the default calendar, the old default keeps its flag until a refresh.

## Reminders

### REM-1 · major · **FIXED** · Quick add: "every 2 weeks on tuesday at 10 review" becomes Saturdays
- **Actual:** Title "Tuesday review", `FREQ=WEEKLY;INTERVAL=2;BYDAY=SA` (from tomorrow's weekday).
- **Where:** `src/server/reminders/lib/parse.ts`. The "every N weeks" branch doesn't take an "on <weekday>" after it.
- **Fix:** After an interval rule, parse `on <DAY_RE>(, and <DAY_RE>)*` into BYDAY. Add a test. **S**

### REM-2 · major · **FIXED** · Quick add: "on the last friday of every month at 16 review" becomes the 12th
- **Actual:** Title "The last friday of review", `FREQ=MONTHLY;BYMONTHDAY=12`.
- **Where:** `parse.ts`. The `ORDINALS` table includes "last", but the "<ordinal> <weekday> of every month" form isn't handled.
- **Fix:** Map it to `FREQ=MONTHLY;BYDAY=-1FR` (and 1MO and so on), and add tests. **S–M**

### REM-3 · major · **FIXED** · Advance alerts on repeating reminders fire only for the first occurrence (code, simulated)
- **Repro:** A daily 09:00 reminder with alerts "at time" and "10 min before".
  - Day 1 sends 08:50 and 09:00.
  - Day 2 and later send only 09:00.
- **Why:** The reminder moves to the next occurrence only after that occurrence has passed, and by then offsets > 0 are dropped.
- **Spec:** This breaks the VITA-136 criterion "Every Monday 09:00, 10 min before arrives at 08:50 and 09:00".
- **Where:** `src/server/reminders/service.ts:457-468` and `src/server/reminders/schedule.ts:33`.
- **Fix:** Also plan alerts for the next occurrence when `next − maxOffset <= now`. The key already contains the occurrence, so it stays idempotent. **M**

### REM-4 · major · **FIXED** · Quick add drops a bare hour after a date word
- **Actual:** "tomorrow 15 call mom" gives title "15 call mom" at **09:00**. MCP `create_reminder at:"tomorrow 15"` goes through the same parser.
- **Where:** `parse.ts:154-168`. A bare hour counts only after "at", "um" or with am/pm/uhr.
- **Fix:** Directly after tomorrow, today, morgen or a weekday, accept `\d{1,2}(:\d{2})?` as the time. **S**

### REM-5 · minor · "tonight at 8" gives 08:00; a past time today is created overdue and sent at once (code, run)
- **Fix:**
  - With "tonight" or "evening", map h < 12 to h + 12.
  - For an explicit "today" in the past, warn in the chip ("in the past") or roll to tomorrow. **S**

### REM-6 · minor · German weekdays aren't understood, and the wrong result blocks the AI fallback
- **Actual:** "am Montag um 9 Arzt" gives title "Am Montag Arzt" on **Sat** 12 Dec 09:00.
- **Where:** `parse.ts:20` (`DAY_RE`) and `:148`.
- **Fix:** Add montag through sonntag and "jeden …", or treat the result as unsure when leftover capitalised date words remain. **S**

### REM-7 · minor · Intervals without a time use the current clock time; "in N months" isn't parsed
- **Actual:** "every 2 weeks" gives Sat 10:30, based on the clock. "in 2 months renew" returns null.
- **Where:** `parse.ts:190, 242-244`. The `in N` units have no months.
- **Fix:** Use `defaultHour` for day/week/month units, and add months. **S**

### REM-8 · minor · Duplicate shows no message (known issue)
- **Steps:** Open a reminder, then ⋯ › Duplicate.
- **Actual:** The view jumps to "… (copy)" with no message.
- **Why:** `setNotice("Duplicated")` lives in `ReminderDetail`, which `RemindersScreen` remounts with `key={reminder.id}` when the URL changes.
- **Where:** `src/components/reminders/ReminderDetail.tsx:575`, `:384-402` and `RemindersScreen.tsx:104`.
- **Fix:** Lift the notice into `RemindersScreen` (next to `UndoToast`), or pass it as `?flash=duplicated` and read it on mount. **S**

### REM-9 · minor · Linking accepts an item that doesn't exist
- **Steps:** On a reminder, click Link a task…, type `9999`, then Link.
- **Actual:** It saves the chip "Task #9999", a dead link, with no error.
- **Where:** `src/app/(app)/reminders/actions.ts` and `service.ts:122`. `link` is stored unchecked.
- **Fix:** Look up the target in the service and return "No task #9999". The search picker, already listed as a follow-up, would remove the problem. **S**

### REM-10 · minor · Snooze on a reminder that isn't due yet moves it earlier
- **Steps:** "Drink water & stretch" is due 19:00. At 17:50, choose Snooze › For 10 minutes.
- **Actual:** It now fires at 18:00, an hour earlier.
- **Fix:** Snooze from `max(now, dueAt)`, or hide Snooze until the reminder is due. **S**

### REM-11 · polish · The repeat preview still lists the occurrence that was just done
- **Steps:** Mark "CrossFit bag packen" done.
- **Actual:** When moves to Mon 14.12., but the preview still says "Next: Fri 11.12., Mon 14.12., Wed 16.12.".
- **Where:** `ReminderDetail.tsx:291`, which expands from `now` instead of `dueAt`.
- **Fix:** Expand from `max(now, dueAt)`. **S**

### REM-12 · minor · MCP `list_reminders` for "tomorrow" misses repeating reminders (code)
- **Where:** `src/mcp/tools/reminders.ts:126-138` and `service.ts:347-348`. Only the current `dueAt` is checked.
- **Fix:** Expand reminders that have an rrule within [from, to). **M**

### REM-13 · polish · The monthly chip shows a weekday
- **Actual:** "pay rent on the 1st every month" shows the chip "Fri 09:00 · monthly on the 1st".
- **Fix:** Leave out the weekday for monthly and yearly rules. **S**

### SEARCH-1 · minor · Search doesn't escape LIKE wildcards (reported by shell QA as SHELL-8)
- **Steps:** Type `%%` or `__` into ⌘K search, the calendar filter, or the reminders search.
- **Expected:** Only items whose text contains those characters.
- **Actual:** Every event and reminder matches.
- **Where:**
  - `src/server/calendar/events.ts:151` (`getRange` text filter)
  - `src/server/calendar/events.ts:648` (search)
  - `src/server/reminders/service.ts:343`
- **Fix:** Escape `\ % _`, as `likeEsc` in `src/server/mail/list.ts:58` does. **S**

## Notifications

### NOTIF-1 · major · **FIXED** · During setup, reminder emails go to the temporary setup user
- **Steps:**
  1. Fresh install. Sign in with admin/admin and create an account.
  2. Configure SMTP in the setup wizard.
  3. Let the worker run.
- **Actual:** The overdue "Call the notary…" reminder was emailed to `admin@bootstrap.invalid` (seen in the SMTP sink). Its channel is WhatsApp, which falls back to Mail by design.
- **Where:** `src/server/notify/prefs.ts:47-57` (`getRecipientEmail`). It falls back to the *first* user by `createdAt`, which is the bootstrap admin until setup finishes.
- **Fix:** Skip the bootstrap user and `*.invalid` addresses. Prefer the newest verified user, or return null (and skip) until setup is done. **S**

### NOTIF-2 · minor · Digest retry loop when no channel is ready; late digest times are cut short (code)
- **Why:** When `notify` inserts nothing because no channel is ready, the digest is rebuilt every 20 s for 2 h. The `emptyDigest` cache only covers empty days. A digest time after 22:00 gets a shorter window, because it doesn't wrap past midnight.
- **Where:** `src/server/notify/scheduled.ts:42-51`.
- **Fix:** Also cache "no channel" per key. Wrap the window across midnight. **S**

### NOTIF-3 · minor · "Urgent news" offers Email when urgency scoring is off
- **Actual:** Without an Anthropic key, scoring is disabled (worker log: "urgency scoring disabled"). Picking Email still looks like it will work, but nothing is ever sent.
- **Fix:** In the Urgent news row, show "Needs an Anthropic key, so nothing is scored" with a link to Email and API keys. **S**

### NOTIF-4 · polish · Quiet hours with start = end silently turn them off (code)
- **Where:** `src/server/reminders/lib/time.ts:122`. The form doesn't validate it.
- **Fix:** Validate in the form, or show "Off". **S**

### NOTIF-5 · polish · The digest time input has no label, and saving works two ways
- **Actual:**
  - The time input's accessible name is its value ("07:30"), not "Send at".
  - The channel pills save immediately, but the time needs "Save changes".
- **Fix:** Add `aria-label="Digest time"`. Save the time on change, or show the Save bar for both. **S**

### NOTIF-6 · polish · Reminder quiet hours use the reminder's own time zone (code)
- **Detail:** Settings says the times are in the profile zone. The two differ only for reminders created in another zone.
- **Where:** `service.ts:472`.
- **Fix:** Use `getTimeZone()`. **S**

## Cross-area (other sessions' files, not fixed here)

- **X-1 (infra):** The shared Postgres :5433 ran out of connections ("too many clients") with six QA sessions, each running a dev server and a worker with a pool of 10. `max_connections` was then raised to 300.
- **X-2 (shell):** A hydration mismatch occurs when a page is server-rendered with `?settings=…` open. `#content` gets `style="overflow:hidden"` on the client only (`src/components/shell/*`).
- **X-3 (auth/settings):** With `DEV_AUTH_BYPASS=true`, saving any setting fails with "No account is signed in (DEV_AUTH_BYPASS)" until `/setup` has been completed. The message is clear, but QA sessions need to know this.
- **X-4 (reminders page metadata):** The `/reminders` tab title is "Command Center", while `/calendar` has "Calendar".

## What works
- **Calendar views:** Day, week and month, with Prev/Next/Today and the keyboard shortcuts D/W/M/T/N, ← → and Esc.
- **Calendar data:** The now-line, work-hours shading, the overlap "+1", the month "+n more" (opens the day), the calendar filters and the smart target rule picking a calendar.
- **Event editing:**
  - Create, edit and delete with a confirm step.
  - End-before-start is rejected.
  - Editing a recurring master keeps the earlier occurrences.
  - The outbox writes to the sample provider and shows "saving to provider…".
- **Event panel:** Attendees, RSVP buttons and Join Teams.
- **Reminders basics:**
  - Quick add with the common phrases: tomorrow at 9, 9pm, in 2 hours, every monday, every weekday, every day, Dec 31, 24.12., ISO dates, "Mon and Wed".
  - The live chip preview.
  - Done on a repeating reminder moves it to the next occurrence and logs it.
  - Snooze writes a delivery-log entry and shows a "Snoozed" badge.
  - Duplicate creates the copy.
- **Reminders channels:**
  - The channel warning banner changes once Email is ready.
  - Channel fallback to Mail is logged in the delivery log ("sent by Mail instead").
- **Notifications settings:**
  - The three rows (Reminders, Urgent news, Morning digest).
  - Pickers offer only ready channels. A saved broken choice stays visible and is marked "isn't set up".
  - Send test works for Reminders and Digest (mail arrived at the sink).
  - The digest preview text matches the email.
  - The SMTP test email and the setup verification flow work.
- **Worker job `notify:scheduled`:**
  - With the digest time set to 17:57, exactly one digest email arrived at 17:57:38 (key `digest:2026-12-11:mail`).
  - The reminder snoozed to 18:00 arrived at 18:00:18, sent by Mail instead of Telegram, and was logged.
- **Layout:** Phone width (375) on /calendar and /reminders, with no horizontal overflow. The app is dark-only by design (light `prefers-color-scheme` changes nothing).

## Could not test
- Real Google, Microsoft or iCloud two-way sync, webhooks and the Proton link. Only sample data and mocks.
- Telegram and WhatsApp delivery, Telegram reply buttons and the 24 h signed mark-done link. No test double for those APIs.
- DST transitions in the UI. The parser and expansion were checked in code only.
- Drag-to-move and drag-to-resize events, and dragging a task into the calendar ("Plan tasks"). I didn't exercise these with the mouse.
- Busy blockers and Find free time booking. Only covered by the earlier UX session.
- Whether the repeating "Drink water" still fires at its 19:00 occurrence after being snoozed from 19:00 to 18:00. The snooze rewrote `due_at` to 18:00, so this is worth a check when fixing REM-10.
