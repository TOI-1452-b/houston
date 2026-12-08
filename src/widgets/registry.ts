// Every widget, one per module. A new module registers its widget here (one line).
import type { WidgetDef } from "./types";
import { newsWidget } from "./news";
import { projectsWidget } from "./projects";
import { calendarWidget } from "./calendar";
import { mailWidget } from "./mail";
import { readingWidget } from "./reading";
import { assistantWidget } from "./assistant";
import { notesWidget } from "./notes";
import { remindersWidget } from "./reminders";
import { analyticsWidget } from "./analytics";

// Read lazily: widgets that import DB code are async modules under Turbopack (postgres is an
// ESM external), and an eagerly built array can capture them before they finish loading.
const list = (): WidgetDef[] => [
  newsWidget,
  projectsWidget,
  calendarWidget,
  mailWidget,
  readingWidget,
  assistantWidget,
  notesWidget,
  remindersWidget,
  analyticsWidget,
];

/** All widgets, in library order. */
export const widgetList = (): WidgetDef[] => list().filter(Boolean);
export const widgetById = (id: string) => widgetList().find((w) => w.id === id);
