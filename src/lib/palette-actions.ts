import type { ModuleId } from "./modules";

/**
 * ⌘K "Actions" group. Modules add their actions here (one line each). `settings:<section>.<row>`
 * opens the settings modal over the current page (rows in src/lib/settings-sections.ts).
 */
export type PaletteAction = { label: string; href: string; module?: ModuleId; keywords?: string };

export const PALETTE_ACTIONS: PaletteAction[] = [
  { label: "Edit dashboard", href: "/?edit=1", keywords: "widgets layout" },
  { label: "Keyboard shortcuts", href: "#shortcuts", keywords: "keys help hotkeys ?" },
  { label: "Open settings", href: "settings:", keywords: "preferences options ⌘," },
  { label: "Change time zone", href: "settings:profile.timezone" },
  { label: "Rotate MCP token", href: "settings:mcp.token", keywords: "claude desktop" },
  { label: "Recent MCP calls", href: "settings:mcp.activity", keywords: "claude activity assistant tools today" },
  { label: "Voice briefing settings", href: "settings:voice", keywords: "mic speak read aloud" },
  { label: "Edit urgency rules", href: "settings:news.rules", module: "news", keywords: "score threshold" },
  { label: "Mail settings", href: "settings:mail", module: "mail", keywords: "mailboxes signature smart boxes" },
  {
    label: "Calendar settings",
    href: "settings:calendar",
    module: "calendar",
    keywords: "work hours default calendar",
  },
  { label: "Connect an account", href: "settings:connections", keywords: "google microsoft icloud proton" },
  { label: "New task", href: "/projects?new=1", module: "projects" },
  { label: "New calendar event", href: "/calendar?new=1", module: "calendar", keywords: "meeting appointment" },
  { label: "Connect calendar", href: "/calendar?connect=1", module: "calendar", keywords: "google microsoft outlook icloud proton" },
  { label: "Upload PDF", href: "/reading?upload=1", module: "reading" },
  { label: "Add RSS source", href: "settings:news.sources", module: "news" },
  { label: "New note", href: "/notes?new=1", module: "notes", keywords: "write jot" },
  { label: "Compose mail", href: "/mail?box=focus&compose=1", module: "mail", keywords: "email write new message" },
  { label: "Send test WhatsApp message", href: "settings:notifications.channels", module: "reminders" },
  { label: "New reminder", href: "/reminders?new=1", module: "reminders", keywords: "remind me alert" },
];
