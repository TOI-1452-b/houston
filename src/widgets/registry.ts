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

export const WIDGET_LIST: WidgetDef[] = [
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

export const widgetById = (id: string) => WIDGET_LIST.find((w) => w.id === id);
