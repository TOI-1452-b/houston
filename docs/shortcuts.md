# Keyboard shortcuts

Houston has one set of app-wide shortcuts, a ⌘K launcher that lists every action with its keys, and a
cheat sheet on `?`. Every shortcut except the four fixed ones can be changed, reset or turned off in
the launcher (select a row, press ⌘K, then "Change shortcut") or in Settings › Shortcuts
(`?settings=shortcuts`). Changes are stored per user in the `shortcut_bindings` table.

## Grammar

Shortcuts are a **module key** followed by a **verb key**:

    ⇧M  then  N        new mail
    ⇧C  then  G        go to the calendar

- The module key is Shift plus the module's letter. After pressing it a small panel at the bottom of the
  screen lists the keys that can follow; it closes after 1.5 s or on Esc.
- The second key can be pressed with or without Shift still held.
- `G` is always "go to the module", `N` is always "new …", `,` is always the module's settings.
- Fixed shortcuts (`⌘K`, `/`, `?`, `⌘,`) cannot be changed, so the launcher and settings are always
  reachable.

Why Shift + letter: every page already uses plain letters for its own keys (mail J/K/E/R/A/F/C/U and
G then I/S/D, calendar T/D/W/M/N, dashboard E, voice V). Plain-letter global shortcuts would take those
over. With a Shift leader, page keys keep working, and the global engine consumes only the keys of a
sequence it recognises (capture phase, `stopPropagation`), so pages that ignore Shift (mail, calendar)
never see them.

Shortcuts never fire while typing in an input, textarea, select or editor (contenteditable), or while
another dialog is open. `⌘K` and `⌘,` work everywhere.

## Defaults

| Module key | Key | Action |
| -- | -- | -- |
| fixed | ⌘K | Open the launcher |
| fixed | / | Search (opens the launcher) |
| fixed | ? | Keyboard shortcuts (this list) |
| fixed | ⌘, | Open settings |
| ⇧O Overview | G | Go to overview |
| | E | Edit dashboard |
| ⇧M Mail | G | Go to inbox |
| | N | New mail |
| | S | Sent |
| | D | Drafts |
| | , | Mail settings |
| ⇧C Calendar | G | Go to calendar |
| | N | New event |
| | T | Today |
| | C | Connect calendar |
| | , | Calendar settings |
| ⇧P Projects | G | Go to projects |
| | N | New task |
| | P | New task in project… (pick a project) |
| | O | Open project… (pick a project) |
| ⇧N Notes | G | Go to notes |
| | N | New note |
| ⇧R Reminders | G | Go to reminders |
| | N | New reminder |
| | T | Send test WhatsApp message |
| ⇧B Reading (books) | G | Go to reading |
| | U | Upload PDF |
| ⇧F News (feed) | G | Go to news |
| | R | Edit urgency rules |
| | S | Add RSS source |
| ⇧S Settings | K | Shortcut settings |
| | Z | Change time zone |
| | C | Connect an account |
| | V | Voice briefing settings |
| | T | Rotate MCP token |
| | A | Recent MCP calls |

Actions of a module that is switched off are hidden and their shortcuts do nothing.

## Page keys (not changeable here, shown in the cheat sheet)

- Mail: J/K next/previous, E archive, R reply, A reply all, F forward, U read/unread, C compose,
  / search, G then I/S/D inbox/sent/drafts.
- Calendar: T today, D/W/M day/week/month, ←/→ previous/next, N new event, / search.
- Overview: E edit dashboard. Everywhere: V voice briefing.

Recording a custom shortcut warns when it matches one of these page keys on that page (the global
shortcut would take it over there) and refuses browser-reserved combinations (⌘W, ⌘T, ⌘N, ⌘Q, ⌘R, ⌘L).

## Conflicts

Two shortcuts conflict when they are equal or one is the start of the other (`⇧M` would shadow
`⇧M N`). Saving a conflicting shortcut is allowed only after confirming; the other action loses its
shortcut.

## Code

- `src/lib/shortcuts/` — key parsing/formatting, the sequence matcher, conflict checks, fuzzy search,
  the action registry (built from `src/lib/palette-actions.ts` plus module navigation).
- `src/components/shortcuts/` — provider (global key engine), sequence panel, recorder, cheat sheet.
- `src/components/shell/CommandPalette.tsx` — the launcher.
- `src/db/schema/shortcuts.ts`, `src/server/shortcuts/` — per-user overrides; MCP `list_shortcuts`.
