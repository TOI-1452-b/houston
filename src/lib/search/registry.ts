import type { SearchProvider } from "./types";
import { newsSearch } from "./news";
import { projectsSearch } from "./projects";
import { calendarSearch } from "./calendar";
import { mailSearch } from "./mail";
import { readingSearch } from "./reading";
import { assistantSearch } from "./assistant";
import { notesSearch } from "./notes";
import { remindersSearch } from "./reminders";

export const SEARCH_PROVIDERS: SearchProvider[] = [
  newsSearch,
  projectsSearch,
  calendarSearch,
  mailSearch,
  readingSearch,
  assistantSearch,
  notesSearch,
  remindersSearch,
];
