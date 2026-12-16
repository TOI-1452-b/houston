# Houston design system: Mission Glass

> **Current direction (2026-12-16, by the user): Mission Glass.** The user asked to keep the current layout and content
> (greeting sentence, widget cards, page frames) and give it an Apple-style frosted-glass material over a slow field of
> floating matte shapes. This section wins wherever the older Mission sections below disagree.
>
> - **Material:** every panel (`bg-card`, `bg-card-hover`, `[data-card]`, `[data-glass]`) is translucent and frosts what is
>   behind it (`backdrop-filter: blur(20px)` on a `::before` behind the panel, from globals.css), with a 1px light edge (`border-border`) and a
>   top glint plus a soft drop (`--shadow-glass`, applied to `[data-card]`/`[data-glass]`). Nested panels don't frost twice.
>   Use `bg-card` for any surface so it frosts; never an opaque literal colour.
> - **Ambient field:** `shell/Ambient.tsx` draws four thick graphite tubes that bend at soft right angles, shaded with a
>   brushed-metal sheen (`--color-tube-lo/mid/hi/shadow`), drifting over 90s under a fine grain. Monochrome on purpose (the
>   user's reference: graphite, silver, near-black): the only colour in the app is its signals. Decorative, `aria-hidden`,
>   still under reduced motion. The sheen is the one gradient allowed.
> - **Palette:** near-black neutral ground (dark) or pale silver (light), neutral glass, no tinted greys.
> - **Modes:** dark (deep night ground, smoked glass) is the default; light is frosted white glass over a pale field.
> - **Type:** the system face (`-apple-system`, SF Pro on Apple devices; Host Grotesk elsewhere) and `ui-monospace`
>   (SF Mono; Atkinson Hyperlegible Mono elsewhere). Mono still only for measured values.
> - **Shape:** `rounded-card` 22px, `rounded-inner` 12px, `rounded-chip` 999px (capsules). Buttons, segmented controls,
>   filter chips and icon buttons are capsules (`rounded-full`). Wells (`bg-inner`) are a faint light veil, not dark holes.
> - **Signals unchanged:** amber is you (primary action, needs-you, focus), blue is the machine.
> - **Layout:** unchanged from main (VITA-118), including the overview greeting.

## Base system (Mission)

Hallmark redesign (restyle depth, app screens). Theme: **Mission**, from Hallmark's Console material, chosen by the user on 2026-12-16.
Proposal sheet: `docs/design/hallmark/themes.html`. Before screenshots: `docs/design/hallmark/before/`.

Houston is mission control: the app reads like an instrument kept by a careful person. A graphite ground in three lightness steps,
flat hairline panels, Host Grotesk for what a person reads, Atkinson Hyperlegible Mono for what the system measured.
Two signals with fixed meanings: **amber is you** (the one primary action, what needs you, the current selection, focus),
**cool blue is the machine** (agents, MCP, sync, ids, the system's timestamps). Nothing glows, nothing lifts, nothing floats.
It is not a neon terminal, a glass dashboard or a sci-fi control room.

The layout stays: `Shell` (fixed header, only `#content` scrolls), `Page`, `PageTitle`, `CardRow`, `ScrollArea` and the VITA-118
max heights are unchanged. Only colour, type, radius, surfaces, controls and states change. No gradients (the ScrollArea fade mask is
not a visible gradient), no emoji, no logic changes.

## 1. Tokens

All colour goes through Tailwind tokens defined in `src/app/globals.css` (`@theme`). **Never write a hex, `rgb()`, `rgba()` or
`oklch()` literal in a component** (exceptions: data colours that come from the database, such as a project or calendar colour, and
the token file). The token names are the old ones, so existing classes keep working; new ones are added.

| Token (class) | Role | Dark (default) | Light |
| -- | -- | -- | -- |
| `ground` | page background | oklch(17% .008 250) | oklch(95.5% .005 85) |
| `card` | panel | oklch(21% .009 250) | oklch(99% .003 85) |
| `card-hover` | hovered panel / row | oklch(23.5% .01 250) | oklch(97% .004 85) |
| `inner` | well: inputs, code, list wells inside a panel | oklch(14.5% .007 250) | oklch(93.5% .006 85) |
| `chip` | neutral chip / soft button | oklch(26% .01 250) | oklch(91% .007 85) |
| `chip-hover` | hovered soft button | oklch(29% .01 250) | oklch(88% .008 85) |
| `line` | hairline between rows, inside panels | oklch(28% .01 250) | oklch(89% .007 80) |
| `border` | panel edge | oklch(31% .01 250) | oklch(86% .008 80) |
| `border-strong` | control outline, selected row spine | oklch(42% .012 250) | oklch(72% .01 80) |
| `text` | ink | oklch(95% .005 250) | oklch(19% .01 60) |
| `text-soft` | secondary ink | oklch(83% .008 250) | oklch(32% .01 60) |
| `muted` | labels, meta | oklch(71% .01 250) | oklch(45% .012 60) |
| `faint` | least text, still 4.5:1 on `card` | oklch(66% .01 250) | oklch(50% .012 60) |
| `accent` | amber: you | oklch(82% .15 80) | oklch(52% .13 65) |
| `accent-ink` | text on an amber fill | oklch(18% .04 75) | oklch(99% .004 85) |
| `accent-soft` | amber tint (chip, selected) | oklch(29% .05 80) | oklch(93% .05 80) |
| `accent-text` | amber as text on `card` | oklch(84% .14 80) | oklch(48% .13 60) |
| `blue` (= cool) | the machine | oklch(77% .12 245) | oklch(50% .14 250) |
| `blue-soft` | cool tint | oklch(29% .05 245) | oklch(93% .035 245) |
| `ok` | done, healthy | oklch(76% .13 150) | oklch(48% .12 150) |
| `ok-soft` | ok tint | oklch(26% .035 150) | oklch(93% .04 150) |
| `bad` | failed, destructive | oklch(72% .16 25) | oklch(50% .17 25) |
| `bad-soft` | bad tint | oklch(26% .04 25) | oklch(94% .03 25) |
| `violet` | data colour only (calendars, accounts) | oklch(76% .09 290) | oklch(50% .12 290) |
| `focus` | focus ring | = accent | = accent-text |

Meanings never swap: an amber reading or a blue "needs you" is the theme lying. `ok` and `bad` are for status and diffs only.
Data colours (a calendar's or a project's own colour) are shown as a 3px bar or an 8px square swatch, never as text colour.

Mode: dark is the default. `<html data-mode="light|dark">` is set before paint from `localStorage["houston.mode"]`
(`light`, `dark` or `system`; missing = `dark`). `ModeSwitch` (`src/components/ui/mode.tsx`) changes it.

## 2. Type

- **Host Grotesk** (`font-sans`, `font-display`): 400 for reading, 500 for heads, labels and controls. Never 600+.
- **Atkinson Hyperlegible Mono** (`font-mono`): only what the system measured or wrote: times, dates, counts in a column, percentages,
  ids (`TASK-05`), sizes, durations, keyboard caps, code. **Never** a label, a heading, a tab or a button.
- Every figure that is compared or counted: `num` (tabular).
- Labels, table heads, tile titles, nav: Host Grotesk 500, a step smaller, **sentence case, no letter-spacing, never uppercase**.
  `.tile-title` now renders that way (13px/500, `muted`). Do not uppercase anything.

Scale (px, ratio about 1.15, fixed, not fluid):

| Step | Size / line | Use |
| -- | -- | -- |
| `xs` | 12 / 16 | meta, chips, key caps |
| `sm` | 13 / 18 | labels, rows, controls |
| `base` | 14 / 21 | body (app default) |
| `md` | 15 / 22 | panel heads, list item titles |
| `lg` | 17 / 24 | sub-heads, panel titles |
| `xl` | 20 / 26 | detail-panel titles |
| `2xl` | 28 / 32 | page `<h1>` (32 from md) |
| `reading` | 40 / 40 | one reading per tile, mono 400, -0.04em |

Heads: 500, letter-spacing -0.02em (h1 -0.03em), one colour (`text`). The overview briefing sentence is the one large statement:
Host Grotesk 400, 30 to 40px, `text-soft`, its links underlined in `border-strong` and turning amber on hover.

## 3. Space and density

- 4px base. Panel padding 20px (`px-5 py-4`), 16px on phones. Row height 36 to 40px. Gaps: 12px between panels in a `CardRow`, 8px
  between controls, 24px between page sections (from `Page`).
- Controls 32px (`sm`) or 36px (`md`), with a 40px+ hit area on touch (padding or `::after`). Inputs 36px.
- Panels that are one tool (Mail's three panes, a board with its detail panel) may be joined into one surface with 1px seams:
  `<Panels>` from `ui/layout` (container `bg-border gap-px`, children `bg-card`). Independent widgets keep a 12px gap.

## 4. Radius and elevation

| Token | px | Use |
| -- | -- | -- |
| `rounded-card` | 10 | panels, cards, tiles, dialogs, popovers |
| `rounded-inner` | 6 | controls, inputs, wells, list rows, menus items |
| `rounded-chip` | 4 | chips, tags, key caps, checkboxes |
| `rounded-full` | | avatars, the progress track end only |

One radius per nesting level. No `rounded-[NNpx]` literals; use the tokens (`rounded-card`, `rounded-inner`, `rounded-chip`).

Elevation is lightness, never shadow: `ground` < `card` < `card-hover`; wells (`inner`) sink below `card`. Panels are a 1px `border`
with `card` inside. Overlays (dialogs, popovers, the palette, menus) are `card` with a 1px `border-strong` edge over a scrim
`bg-scrim` (ground at 70%). The only shadow allowed is `shadow-overlay` on floating overlays (a 1px ring plus a short dark drop),
no glow.

## 5. Components

- **Card / Tile / panel:** `bg-card border border-border rounded-card`, no shadow, no hover lift. A clickable tile tints to
  `card-hover` and its border to `border-strong`.
- **Tile title:** sentence case 13px/500 `muted`. One badge at most on the right.
- **Reading (`.big`, KPI value):** mono 400, tabular, -0.04em, `text`. Unit beside it in `muted` Host Grotesk.
- **Buttons (`PillButton`, `PillLink`):** 6px radius. `primary` = amber fill, `accent-ink` text (one per view). `outline` =
  1px `border-strong` on `card`. `soft` = `chip`. `ghost` = text only, `card-hover` on hover. `danger` = `bad-soft` fill, `bad` text.
  Hover changes background only; active nudges 1px down (`active:translate-y-px`). Icon buttons are 36px squares at 6px.
- **Chips:** 4px radius, 12px/500, a 1px edge tinted by meaning (`accent` amber, `ok`, `muted`, cool = blue). No status dots.
- **Segmented / tabs:** a `inner` well at 6px with the chosen option as a `card` chip with a `border-strong` edge. Selected text `text`.
- **Inputs:** `bg-inner`, 1px `border`, 6px, 36px; hover `border-strong`; focus = 1px amber line on the border (already global).
- **Checkboxes:** 16px, 4px radius, 1.5px `border-strong`; checked = blue fill (the system recorded it), white tick.
- **Progress:** 4px track `line`, fill `text-soft`; at-risk fill amber. Square ends (`rounded-none`) except the track ends.
- **Lists and tables:** rows divided by 1px `line`; hover `card-hover`; the selected row gets a 2px amber left spine and `card-hover`.
  Times and counts right-aligned mono.
- **Key caps:** mono 11px, 4px radius, 1px `border-strong`, `inner` background. No two-tone bottom edge.
- **Empty states:** what belongs here, plus the one action that fills it. **Loading:** skeleton in `inner` at the shape of the
  content, `rounded-inner`. **Error:** what broke in `bad` text, plus what to do.
- **Score badge (news):** mono figure in a 4px chip; 80+ is amber-soft with amber text.

## 6. Focus and states

Every interactive element: `:focus-visible` ring 2px `focus`, offset 2px, instant (global rule). Eight states on controls: default,
hover, focus-visible, active, disabled (opacity .5, `cursor-not-allowed`), selected, loading (`aria-busy`, label kept), error.
Contrast: text 4.5:1 and UI edges 3:1 in both modes (`faint` is the floor for text).

## 7. Motion

State only. `duration-150` (micro) or `duration-200` (short), `ease-out`. Animate `background-color`, `border-color`, `color`,
`opacity`, `transform` only; never `transition-all`, never width/height/top/left. No hover lift, no reveal on load, no count-up.
`prefers-reduced-motion` turns all of it off (global rule).

## 8. Words

Sentence case everywhere. No eyebrows above headings. No middle-dot meta strings: join two facts with a comma
(`metaLine()` now does that). No arrows glued to link text. Numbers carry their unit or time.

## 9. Do-nots

- No mono on labels, headings, tabs or buttons.
- No uppercase or tracked labels.
- No shadows under cards, no glow, no gradient surfaces.
- No third signal colour; violet exists only as a data colour.
- No hardcoded colour literal in a component; light mode must work everywhere.

## 10. Module checklist (for each screen)

1. Replace colour literals (`#...`, `rgba(...)`, `bg-[#...]`, inline `style` colours that are not data) with tokens.
2. Replace `rounded-[NNpx]` with `rounded-card` / `rounded-inner` / `rounded-chip`.
3. Remove uppercase and tracking from labels; mono only on measured values.
4. Buttons through `PillButton` / `PillLink`; one amber primary per view.
5. Check light and dark, 390px wide, keyboard focus, and the empty, loading and error states the screen already has.
