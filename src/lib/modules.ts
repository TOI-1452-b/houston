// Single source of truth for sections/modules. Routes, ⌘K "Pages", breadcrumbs,
// widgets and MCP tool groups all key off these ids.
export type ModuleId =
  | "news"
  | "projects"
  | "calendar"
  | "mail"
  | "reading"
  | "assistant"
  | "notes"
  | "reminders"
  | "analytics";

export type ModuleDef = {
  id: ModuleId;
  label: string;
  href: string | null; // null = no page of its own
  /** Always on, independent of dashboard widgets (e.g. MCP / Assistant). */
  alwaysOn?: boolean;
  keywords?: string[];
};

export const MODULES: ModuleDef[] = [
  { id: "news", label: "News & urgent", href: "/news", keywords: ["feed", "urgent", "rss"] },
  { id: "projects", label: "Projects & tasks", href: "/projects", keywords: ["tasks", "kanban", "milestones"] },
  { id: "calendar", label: "Calendar", href: "/calendar", keywords: ["events", "agenda"] },
  { id: "mail", label: "Mail", href: "/mail", keywords: ["inbox", "email"] },
  { id: "reading", label: "Reading", href: "/reading", keywords: ["books", "pdf", "library"] },
  // No page of its own: MCP, urgency rules and sources live in the settings modal.
  { id: "assistant", label: "Assistant", href: null, alwaysOn: true, keywords: ["mcp", "claude", "rules"] },
  { id: "notes", label: "Notes", href: "/notes", keywords: ["note", "checklist"] },
  { id: "reminders", label: "Reminders", href: "/reminders", keywords: ["remind", "alerts"] },
  { id: "analytics", label: "Last 7 days", href: null },
];

export const moduleById = (id: string) => MODULES.find((m) => m.id === id);
export const moduleByPath = (path: string) =>
  MODULES.find((m) => m.href && (path === m.href || path.startsWith(m.href + "/")));
