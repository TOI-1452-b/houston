// All MCP tool groups. A module registers its tools here (one line).
import type { ToolGroup } from "./types";
import { coreTools } from "./tools/core";
import { newsTools } from "./tools/news";
import { projectsTools } from "./tools/projects";
import { calendarTools } from "./tools/calendar";
import { mailTools } from "./tools/mail";
import { readingTools } from "./tools/reading";
import { assistantTools } from "./tools/assistant";
import { notesTools } from "./tools/notes";
import { remindersTools } from "./tools/reminders";
import { analyticsTools } from "./tools/analytics";
import { connectionsTools } from "./tools/connections";
import { shortcutsTools } from "./tools/shortcuts";
import { contactsMailTools, contactsProjectTools } from "./tools/contacts";
import { agentsTools } from "./tools/agents";

export const TOOL_GROUPS: ToolGroup[] = [
  { module: "core", tools: coreTools },
  { module: "core", tools: connectionsTools },
  { module: "core", tools: shortcutsTools },
  { module: "news", tools: newsTools },
  { module: "projects", tools: projectsTools },
  { module: "projects", tools: contactsProjectTools },
  { module: "projects", tools: agentsTools },
  { module: "calendar", tools: calendarTools },
  { module: "mail", tools: mailTools },
  { module: "mail", tools: contactsMailTools },
  { module: "reading", tools: readingTools },
  { module: "assistant", tools: assistantTools },
  { module: "notes", tools: notesTools },
  { module: "reminders", tools: remindersTools },
  { module: "analytics", tools: analyticsTools },
];
