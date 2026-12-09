// Serializable data the Calendar page hands to its client components.
import type { CalendarView, TaskBar } from "@/server/calendar/events";
import type { CalendarPrefs } from "@/server/calendar/config";
import type { Conflict, Occurrence, TargetRule } from "@/server/calendar/pure";

export type ViewMode = "day" | "week" | "month";

export type BlockerRuleView = {
  id: number;
  sourceCalendarId: number;
  targetCalendarId: number;
  enabled: boolean;
  workHoursOnly: boolean;
  skipAllDay: boolean;
};

export type CalendarPageData = {
  view: ViewMode;
  date: string;
  today: string;
  tz: string;
  prefs: CalendarPrefs;
  from: string;
  to: string;
  days: string[];
  calendars: CalendarView[];
  occurrences: Occurrence[];
  conflicts: Conflict[];
  taskBars: TaskBar[];
  openTasks: TaskBar[];
  targetRules: TargetRule[];
  blockerRules: BlockerRuleView[];
  palette: string[];
  openEventId: number | null;
  findDuration: number | null;
  openConnect: boolean;
  openNew: boolean;
  flash: { connected: string | null; error: string | null };
  /** Google / Microsoft sign-in is set up (Settings › Connections, VITA-153). */
  connectReady: { google: boolean; microsoft: boolean };
  activeModules: ("calendar" | "mail")[];
};

export type { CalendarView, Occurrence, TaskBar, Conflict };
