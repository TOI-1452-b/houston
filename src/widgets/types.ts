import type { ModuleId } from "@/lib/modules";

export type WidgetSize = "S" | "M" | "L" | "XL";

/** Columns (of 12) per size. XL may be 8 or 12; layout rows store the exact cols. */
export const SIZE_COLS: Record<WidgetSize, number> = { S: 3, M: 4, L: 6, XL: 8 };

export type WidgetProps = {
  size: WidgetSize;
  cols: number;
  rows: number;
};

/**
 * Widget contract (VITA-132). A module is active only while its widget is on the
 * dashboard. `component` is an async server component rendering the tile; it
 * receives its size so each size can show different content.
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
  /** Heights in row units (160 px) the widget supports. Default [1]. */
  heights?: (1 | 2)[];
  /** Lowest role that may add the widget. Single-owner app: always "owner" for now. */
  minRole?: "owner";
  /** One-line empty state shown when the module needs setup (e.g. "Connect your first mailbox"). */
  emptyState?: string;
  component: (props: WidgetProps) => Promise<React.ReactNode> | React.ReactNode;
};
