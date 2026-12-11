# QA: Notes, Settings modal, Auth

Branch `claude/qa-notes-settings-ddadc1`, tested 2026-12-11 against `main` @ ccb20af.

Setup: dev server on :3226 (`DEV_AUTH_BYPASS=true`, DB `houston_qa_notes`, sample seed, bucket `houston-qa-notes`)
and a second dev server on :3227 (`DEV_AUTH_BYPASS=false`, DB `houston_qa_auth`, empty seed, own `distDir`).
Mail went to a local SMTP sink on 127.0.0.1:2525 (nothing left the machine). Test owner `qa-owner@example.test`
(password in the worktree `.env` comments).

Counts: **1 blocker, 2 major, 5 minor, 9 polish.**

| ID | Severity | Summary |
| -- | -- | -- |
| AUTH-1 | blocker | Server actions run without a session: anyone can rotate the MCP token and get full MCP access |
| AUTH-2 | major | Open redirect after sign-in: `/login?next=/%09/evil.example` |
| NOTES-1 | major | Stored XSS: SVG/HTML attachments are served inline from the app origin |
| NOTES-2 | minor | "New note" doesn't focus the title; the first keystrokes are lost |
| NOTES-3 | minor | Locking a note leaves its attachments (and title) readable |
| AUTH-3 | minor | Login redirect from `/` drops the query (`/?settings=notifications` lands on plain `/`) |
| AUTH-4 | minor | Sign-in rate limit is only Better Auth's default (3 tries / 10 s, in memory) |
| SET-1 | minor | Hydration error in Settings › Security ("N min ago") |
| SET-2 | polish | User-facing text names settings sections that no longer exist ("Email & API keys", "Claude & MCP", …) |
| SET-3 | polish | Storage section counts only Reading files; notes (and mail) attachments are missing |
| SET-4 | polish | Dev bypass: SMTP test/save and Profile email fail with "No account is signed in" |
| NOTES-4 | polish | Delete uses the native `confirm()` and has no undo toast |
| NOTES-5 | polish | "Recently deleted since 11/12/2026" ignores the date-format setting |
| NOTES-6 | polish | At phone width the toolbar hides Bold but keeps Italic |
| NOTES-7 | polish | Small images are stretched to the full editor width |
| NOTES-8 | polish | Lock bar wraps awkwardly (close button alone on a third line) |
| AUTH-5 | polish | Unnamed controls in setup/settings (checkbox named "on", TLS switch, step buttons) |

---

## Blocker

### AUTH-1 · Server actions run without a session (MCP token takeover)
- **Steps:** with no cookie, `POST http://localhost:3227/login` with headers `Next-Action: <id of rotateTokenAction>`,
  `Accept: text/x-component`, body `[]`. The response holds a fresh `cc_…` MCP token plus the ready-made config. That
  token then works on `/mcp` (`tools/list` answered, so read/send mail, delete data… all open). Same for
  `telegramLinkStatus` (returned data) and every other action without its own check.
- **Expected:** 401/"Not signed in" for anyone but the owner.
- **Actual:** the action runs. `src/proxy.ts` lets `/login`, `/forgot-password`, `/reset-password` through, and Next
  executes *any* server action on *any* page POST. Action IDs are stable per build, so everyone who runs the same
  Docker image has the same IDs (they're also in the public client chunks).
- **Where:** only `src/server/auth/actions.ts` and `src/app/(auth)/setup/actions.ts` check the viewer. No check in
  `src/server/assistant/actions.ts:10` (`rotateTokenAction`, `saveOpenAIKeyAction`, …), `src/server/notify/actions.ts`
  (e.g. `saveMailRecipientAction` → reroute notifications), `src/server/connections/actions.ts`,
  `src/components/overview/actions.ts` (`deleteModuleDataAction`!), `src/server/news/settings-actions.ts`,
  `src/app/(app)/{mail,calendar,projects,reading,reminders,news}/actions.ts`.
- **Fix (M):** call `assertOwnerOrDevBypass()` at the top of every exported action (or one `ownerAction(fn)` wrapper),
  plus a unit test that imports every `"use server"` module and fails if an export skips the guard. Defence in depth:
  in `proxy.ts`, reject requests with a `Next-Action` header on public paths unless they're the login/setup actions.
  Touches other modules' files, so needs the coordinator's OK.

## Major

### AUTH-2 · Open redirect after sign-in
- **Steps:** open `http://localhost:3227/login?next=%2F%09%2Fexample.org%2Fx`, sign in.
- **Expected:** stays on the app (`/`).
- **Actual:** browser goes to `https://example.org/x`. `safeNext` accepts `/\t/example.org`, the URL parser strips the
  tab, and `window.location.assign` sees `//example.org`.
- **Where:** `src/server/auth/rules.ts:65` (`safeNext`), used by `src/app/(auth)/login/page.tsx:24`,
  `LoginForm.tsx:49`.
- **Fix (S):** reject control characters/backslashes, or resolve with `new URL(next, "http://x")` and require
  `origin === "http://x"`; return `pathname + search + hash`. Add test cases (`/\t/`, `/\n/`, `/%09/`, `\/\/`).

### NOTES-1 · Stored XSS through attachments
- **Steps:** attach an `.svg` (or `.html`) containing `<script>` to a note (drag/drop or `POST /api/notes/6/attachments`),
  open `/api/notes/attachments/<id>` (e.g. "open in new tab").
- **Expected:** active content isn't executed on the app origin.
- **Actual:** served `Content-Type: image/svg+xml` (client-supplied MIME), `Content-Disposition: inline`, no CSP → the
  script runs with the owner's session (and could call the actions in AUTH-1).
- **Where:** `src/app/api/notes/attachments/[attId]/route.ts:16-24`, MIME taken from the client in
  `src/app/api/notes/[id]/attachments/route.ts:21`.
- **Fix (S):** inline only for an allowlist (png/jpeg/gif/webp/avif, pdf, text/plain, audio/video), everything else
  `attachment`; add `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox`
  on the response. Cross-area: the mail attachment route should get the same check (not tested here).

## Minor

### NOTES-2 · "New note" doesn't focus the title
- **Steps:** /notes → click **New note** → start typing.
- **Expected:** caret in Title.
- **Actual:** `document.activeElement` stays `BODY` (checked for 3 s); the typed text is lost.
- **Where:** `src/components/notes/NotesApp.tsx:185-199` (`createNote` only focuses when reusing a blank note).
- **Fix (XS):** after `show(note, true)`, focus `textarea[aria-label='Title']` in a `requestAnimationFrame` (or pass an
  `autoFocusTitle` prop to `NoteEditor`).

### NOTES-3 · Locked notes leave attachments and title in clear
- **Steps:** note with an image → ⋯ › Lock with passphrase → lock. `GET /api/notes/attachments/1` still returns the
  image; DB row keeps `title` in clear (body/doc/plain text are correctly encrypted, old plaintext versions are removed).
- **Expected (VITA-133):** "content never stored in clear text".
- **Fix (S):** at minimum say so in the lock bar ("Title and attached files stay unencrypted"); full fix (M) encrypts
  files in the browser before upload.

### AUTH-3 · Redirect to login drops the query on `/`
- **Steps:** signed out, open `/?settings=notifications` (the link in notification mails).
- **Expected:** `/login?next=%2F%3Fsettings%3Dnotifications`, then back to the modal.
- **Actual:** `/login` (no `next`), lands on `/` without the modal. `/notes?settings=…` works.
- **Where:** `src/server/auth/rules.ts:60`. **Fix (XS):** only skip `next` when `path === "/" && !search`.

### AUTH-4 · Weak sign-in rate limit
- **Steps:** 6 wrong passwords in a row → "Too many attempts. Sign-in unlocks in a few seconds" (3 s countdown).
- **Expected:** a lockout that actually slows guessing (password is the only factor for most owners).
- **Actual:** Better Auth default for `/sign-in/email` (3 per 10 s), memory storage (reset on restart) → ~26k guesses/day.
- **Where:** `src/server/auth/auth.ts:99`. **Fix (S):** `customRules` for `/sign-in/email`, `/forget-password`,
  `/reset-password`, `/two-factor/*` (e.g. 5 per 15 min) and `storage: "database"`.

### SET-1 · Hydration error in Settings › Security
- **Steps:** open any page with `?settings=…` while a session's "last seen" crosses a minute (often).
- **Actual:** React hydration error (`localhost · 14 min ago` vs `13 min ago`), dev overlay "1 Issue"; tree re-renders.
- **Where:** `src/components/settings/SecurityPanel.tsx:18-24, 170` (`ago()` uses `Date.now()` on both sides).
- **Fix (XS):** render the relative time after mount (or pass the server's `now` as a prop). Same pattern as the known
  Mail › Mailboxes "synced N min ago" issue.

## Polish

- **SET-2 · Outdated section names in user text (S).** The modal says "Email and API keys", "Claude and MCP",
  "Dashboard and modules", but messages say: `src/app/mcp/route.ts:12` ("Claude & MCP"),
  `src/app/(auth)/setup/Wizard.tsx:816, 849`, `src/server/assistant/briefing/index.ts:127, 200`,
  `src/server/notify/prefs.ts:112`, `src/server/auth/mail.ts:136`, `src/server/mail/ai.ts:48`,
  `src/server/news/scoring.ts:301` ("Email and keys"), `src/components/mail/settings/Boxes.tsx:389` (also plain text, no
  link). Fix: take the label from `settings-sections.ts`; where it's UI, make it a `SettingsLink`.
- **SET-3 · Storage section is incomplete (S).** `src/app/(app)/settings/sections/storage.tsx:28-38` only sums Reading
  books/papers; note attachments (same bucket, `notes/…`) and mail attachments aren't counted.
- **SET-4 · Dev bypass can't save SMTP (XS, dev only).** With `DEV_AUTH_BYPASS=true` and no session, "Send test email"
  says "No account is signed in (DEV_AUTH_BYPASS)". `saveSmtp` uses strict `assertOwner()`
  (`src/server/auth/actions.ts:96`); SMTP isn't an account change, `assertOwnerOrDevBypass()` would do (keep strict for
  email/password).
- **NOTES-4 · Native confirm on delete (S).** `src/components/notes/NoteEditor.tsx:354` uses `window.confirm`; the rest
  of the app uses its own dialogs. Better: delete at once and show "Moved to Recently deleted · Undo".
- **NOTES-5 · Date format in the deleted banner (XS).** `NoteEditor.tsx:435` hard-codes `toLocaleDateString("en-GB")`
  (shows 11/12/2026 while the profile says DD.MM.YYYY). Use the shared date formatter.
- **NOTES-6 · Bold hidden first on phones (XS).** `src/components/notes/Toolbar.tsx:267` removes equal-priority buttons
  in list order, so Bold goes before Italic. Sort by `prio` then reverse index.
- **NOTES-7 · Small images stretched (XS).** A 40×40 PNG renders at full editor width (blurry). Check the image rules in
  `src/components/notes/notes.css:317` (add `width: auto` / don't upscale).
- **NOTES-8 · Lock bar layout (XS).** At 1024 px the passphrase row wraps and the close × sits alone on a third line.
- **AUTH-5 · Unnamed controls (XS).** Setup finish: checkbox "I saved the token" is exposed as "on"; the SMTP "TLS from
  the start" switch and the setup step-bar buttons have no accessible name.

## Cross-area notes (not fixed here)
- AUTH-1 affects every module's actions file (mail, calendar, projects, reading, reminders, news, notify, connections,
  overview, assistant).
- Mail attachments: check for the same inline/MIME issue as NOTES-1.
- Shell: most pages have the `<title>` "Command Center" (only Calendar names itself).
- Two dev servers on `localhost` share cookies across ports, so a bypass server (:3226) wipes the :3227 session. Test
  artifact, not a product bug; use `127.0.0.1` vs `localhost` when running both.

## What works
- **Setup:** admin/admin login with time-left note, wrong setup password, weak password hint, account creation, custom
  SMTP (relay without login) test mail, wrong/right verification code, basics, skip AI, finish with one-time token +
  config, `/setup` 404 afterwards, settings modal hidden on `/setup`, `/login`, `/forgot-password`.
- **Login/logout:** wrong password (same message), rate-limit countdown, sign out → "You're signed out", `next` for
  deep pages, owner on `/login` redirected.
- **Forgot/reset:** unknown email gets the same answer, owner gets a mail, mismatch error, strength meter, reset signs out
  other devices, used link → "This reset link no longer works".
- **Unauthenticated API:** `/api/notes`, `/api/search`, `/api/overview`, `/mcp`, uploads → 401; pages → login.
- **Notes:** autosave + reload, discard of empty new notes, markdown input rules (`- `, `[ ] `, `## `, `**b**`),
  search (text, `#tag`, table cells), tag add + filter list update, delete → Recently deleted → restore, attachments in
  RustFS, 3000-paragraph note (opens fast, 20 inserts in 65 ms), quick-note widget add → Notes page updates within 10 s,
  ⌘K finds notes, version history panel, lock (body encrypted, plaintext versions dropped, MCP returns title only).
- **Settings modal:** gear, ⌘, toggle, search + arrow keys + Enter, deep links to rows (`mcp.token`, `profile.name`),
  unknown target → Profile, unsaved-changes guard on Esc (Keep editing / Discard / Save and close), Profile save signed
  in, Esc and browser back close it, focus returns to the gear, modal over every page, phone layout (list ↔ section with
  back arrow), legacy `/settings#x`, `/mail/settings#x`, `/assistant#rules` redirects. Secrets: SMTP password shown only
  as `••••9999`, not in HTML/RSC; Google redirect URL shown correctly; Google start without setup → readable error.
- No leftover links to the old `/settings` pages in `src/` or `worker/` (only comments, a test and
  `scripts/check-edges.mjs`).

## Not tested
Passkeys and TOTP (no authenticator), a real Anthropic key, real Google/Microsoft OAuth, diagram/sketch drawing and
keyboard editing, export to PDF/image, version restore, worker purge job, MCP notes tools end to end, light mode (the app
is dark-only by design: `color-scheme: dark`).

## Fix status (2026-12-11)
All findings fixed on `claude/qa-notes-settings-ddadc1`:
- **AUTH-1:** every exported server action now starts with `await assertOwnerOrDevBypass()` (auth and setup keep
  their own stricter checks). `src/server/auth/action-guards.test.ts` fails if a new action skips it. As a second
  layer, the proxy refuses `Next-Action` POSTs on public pages and wherever the page itself isn't allowed
  (`allowsServerAction` in `rules.ts`). Re-test: unauthenticated `rotateTokenAction` on `/login`, `/`, `/notes` and `/setup` → 403.
- **AUTH-2/3:** `safeNext` refuses control characters and backslashes and checks the resolved origin. The redirect
  from `/` keeps its query. Unit tests added.
- **AUTH-4:** Better Auth `customRules`: sign-in, 2FA and email OTP get 10 per 15 min; reset-password requests get
  5 per hour. The login countdown shows minutes for long lockouts. Storage stays in memory per process (DB storage
  would need a new table).
- **NOTES-1:** attachments render inline only for raster images, PDF, plain text, audio and video. Everything else
  downloads as `application/octet-stream`, with a `sandbox` CSP on every response. SVG uploads become file chips.
- **NOTES-2..8, SET-1..4, AUTH-5:** fixed as suggested. Delete moves the note to Recently deleted and shows an Undo
  toast instead of `confirm()`.
- **Also fixed:** adding several files at once kept only the last one (each insert replaced the selected node before it).
