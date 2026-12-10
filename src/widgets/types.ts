import type { ModuleId } from "@/lib/modules";

export type WidgetSize = "S" | "M" | "L" | "XL";

/**
 * What a tile gets. `size` is derived from the area the tile occupies on the grid (mapping in
 * src/components/overview/grid.ts: width S <= 3, M 4, L 5-6, XL 7+ columns; 7+ rows tall = one
 * size more, capped to `sizes`). `cols` / `rows` are the exact cells (w x h; one row = 48 px +
 * 16 px gap). On the phone the tile is full width (cols 12) with its desktop size.
 */
export type WidgetProps = {
  size: WidgetSize;
  cols: number;
  rows: number;
};

/**
 * Widget contract (VITA-132). A module is active only while its widget is on the
 * dashboard. `component` is an async server component rendering the tile; it
 * receives its size so each size can show different content. The tile has a fixed height in edit
 * and view mode: content that does not fit is clipped, so lists should scroll inside.
 */
export type WidgetDef = {
  id: string;
  module: ModuleId;
  title: string;
  description: string;
  sizes: WidgetSize[];
  /** What the module needs to be useful, shown in the widget library. */
  needs?: string;
  /** What adding the widget switches on, shown in the widget library (e.g. "Mail sync, inbox, chat view"). */
  switchesOn?: string;
  /** Lowest role that may add the widget. Single-owner app: always "owner" for now. */
  minRole?: "owner";
  /** One-line empty state shown when the module needs setup (e.g. "Connect your first mailbox"). */
  emptyState?: string;
  component: (props: WidgetProps) => Promise<React.ReactNode> | React.ReactNode;
};
