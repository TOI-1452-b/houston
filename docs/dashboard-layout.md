# Dashboard layout and edit mode

The overview is a grid of widgets (VITA-132: a module is on while its widget is on the dashboard,
desktop or phone). Code: `src/components/overview/grid.ts` (pure math, tested in `grid.test.ts`),
`Dashboard.tsx` (UI), `src/server/dashboard.ts` + `dashboard-ops.ts` (storage and operations),
MCP tools in `src/mcp/tools/analytics.ts` (`dashboardTools`).

## Editing

- The pen button next to the greeting (or `E`, or `/?edit=1`, used by ⌘K and Settings) opens edit mode.
  `Esc` or **Done** leaves it. Nothing edit-related shows outside edit mode.
- **Move:** drag a widget (mouse: anywhere on it; touch: the grip on its top edge). The widget it
  lands on trades places with it or slides into free space in its row; everything else flows up.
- **Resize:** drag the right edge, bottom edge or corner. Size snaps to columns and rows and a label
  shows `columns × rows, size`.
- **Keyboard:** Tab to a widget, arrow keys move, Shift + arrow keys resize, Delete removes. Every
  change is announced in a live region.
- **Remove:** × on the widget. A toast says what turns off and offers **Undo** (no confirm dialog).
- **Add:** the "Add widgets" tray under the grid lists every widget that is not on this layout; one
  click puts it into the first free spot. `/?edit=1&add=<widget>` does the same (used by the
  "X is not on your dashboard" page).
- **Reset** restores the default layout (confirm, then undo in the toast).
- Changes save on their own, 500 ms after the last drop/resize/add/remove (optimistic UI, retry
  toast on failure). There is no Save or Cancel.

## Grid

- Desktop: 12 columns, rows of 48 px with 16 px gaps (64 px per row). A widget is a rectangle
  `x, y, w, h` in cells. Gravity pulls everything up, so there are never empty rows.
  View mode renders a CSS grid whose rows can grow with content (nothing is clipped); edit mode uses
  fixed rows with absolutely positioned tiles so moves animate (`left/top/width/height` transitions,
  off under `prefers-reduced-motion`).
- Limits: height 3–12 rows; minimum width is where the widget's smallest size starts (S 3, M 4, L 5, XL 7).
- Phone: one full-width column, reorder only (drag the grip or arrow up/down). A full-width tile has
  nothing to resize, and phone tiles keep their natural height, so `h` only orders them.

## Size from area

Widgets still render by `size` (`src/widgets/<module>.tsx`); it is derived from the rectangle:

| Width (columns) | Size |
| -- | -- |
| up to 3 | S |
| 4 | M |
| 5–6 | L |
| 7+ | XL |

A tile 7+ rows tall shows one size more (S → M, M → L; never XL by height, XL adds columns side by
side). Then the nearest size the widget supports is used (smaller first). Phone tiles show the size
the widget has on the desktop layout (else the default layout's). Widgets also get `cols` / `rows`
(the exact cells).

## Storage and migration

`dashboard_widgets` has `x, y, w, h` (migration `drizzle/0003_dashboard_grid.sql`, nullable columns
added). The old `size, cols, rows` columns are kept and still written (derived), so an older build can
read the table. Rows without a rectangle are converted by `upgradeLegacyLayout()` on the next
overview or MCP load: the old row packing (rows of 12 columns, leftover columns to the last widget,
row height = tallest widget) becomes rectangles, so the dashboard looks the same. It is idempotent,
only fills `x, y, w, h`, and never touches the old columns.

## MCP

- `get_dashboard_layout`: desktop `x, y, w, h, size`, phone order, active modules, addable widgets.
- `add_widget`: `size` (alias for width S 3 / M 4 / L 6 / XL 8) or `w`/`h`; place with `after`,
  `before`, `index` (reading order), else the first free spot.
- `resize_widget`: `w`, `h`, or `size` (width alias) / `rows` (1 = 4 rows, 2 = 7 rows). Desktop only.
- `move_widget`: desktop `x`/`y` or `index`/`after`/`before`; phone `index`/`after`/`before`.
- `remove_widget` (needs `confirm: true`), `reset_dashboard` unchanged.
