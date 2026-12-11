import type { ModuleId } from "./modules";

/**
 * ⌘K actions. Modules add their actions here (one line each). `settings:<section>.<row>`
 * opens the settings modal over the current page (rows in src/lib/settings-sections.ts).
 * - `id` is stable: custom shortcuts are stored against it, so never rename it.
 * - `shortcut` is the default (docs/shortcuts.md): Shift + the module's letter, then a verb key.
 * - `pick` asks for one more thing in the launcher first; `{id}` in `href` is replaced by the pick.
 * - `group` sorts the row into Create / Module actions / Settings (default: Module actions).
 */
export type PaletteAction = {
  id: string;
  label: string;
  href: string;
  module?: ModuleId;
  keywords?: string;
  shortcut?: string;
  group?: "create" | "actions" | "settings";
  pick?: "project";
};

export const PALETTE_ACTIONS: PaletteAction[] = [
  { id: "overview.edit", label: "Edit dashboard", href: "/?edit=1", keywords: "widgets layout", shortcut: "shift+o e" },
  { id: "core.help", label: "Keyboard shortcuts", href: "#shortcuts", keywords: "keys help hotkeys cheat sheet ?" },
  { id: "core.settings", label: "Open settings", href: "settings:", keywords: "preferences options", group: "settings" },
  { id: "settings.shortcuts", label: "Shortcut settings", href: "settings:shortcuts", keywords: "keys hotkeys customize rebind", shortcut: "shift+s k", group: "settings" },
  { id: "settings.timezone", label: "Change time zone", href: "settings:profile.timezone", shortcut: "shift+s z", group: "settings" },
  { id: "settings.mcp-token", label: "Rotate MCP token", href: "settings:mcp.token", keywords: "claude desktop", shortcut: "shift+s t", group: "settings" },
  { id: "settings.mcp-activity", label: "Recent MCP calls", href: "settings:mcp.activity", keywords: "claude activity assistant tools today", shortcut: "shift+s a", group: "settings" },
  { id: "settings.voice", label: "Voice briefing settings", href: "settings:voice", keywords: "mic speak read aloud", shortcut: "shift+s v", group: "settings" },
  { id: "news.rules", label: "Edit urgency rules", href: "settings:news.rules", module: "news", keywords: "score threshold", shortcut: "shift+f r" },
  { id: "mail.settings", label: "Mail settings", href: "settings:mail", module: "mail", keywords: "mailboxes signature smart boxes", shortcut: "shift+m ,", group: "settings" },
  { id: "calendar.settings", label: "Calendar settings", href: "settings:calendar", module: "calendar", keywords: "work hours default calendar", shortcut: "shift+c ,", group: "settings" },
  { id: "settings.connect", label: "Connect an account", href: "settings:connections", keywords: "google microsoft icloud proton", shortcut: "shift+s c", group: "settings" },
  { id: "projects.new-task", label: "New task", href: "/projects?new=1", module: "projects", keywords: "todo add", shortcut: "shift+p n", group: "create" },
  { id: "projects.new-task-in", label: "New task in project…", href: "/projects/{id}?new=1", module: "projects", keywords: "todo add", shortcut: "shift+p p", group: "create", pick: "project" },
  { id: "projects.open", label: "Open project…", href: "/projects/{id}", module: "projects", keywords: "go jump", shortcut: "shift+p o", pick: "project" },
  { id: "calendar.new-event", label: "New calendar event", href: "/calendar?new=1", module: "calendar", keywords: "meeting appointment", shortcut: "shift+c n", group: "create" },
  { id: "calendar.today", label: "Today in calendar", href: "/calendar?view=day", module: "calendar", keywords: "day agenda", shortcut: "shift+c t" },
  { id: "calendar.connect", label: "Connect calendar", href: "/calendar?connect=1", module: "calendar", keywords: "google microsoft outlook icloud proton", shortcut: "shift+c c" },
  { id: "reading.upload", label: "Upload PDF", href: "/reading?upload=1", module: "reading", keywords: "book add", shortcut: "shift+b u", group: "create" },
  { id: "news.add-source", label: "Add RSS source", href: "settings:news.sources", module: "news", keywords: "feed", shortcut: "shift+f s" },
  { id: "notes.new", label: "New note", href: "/notes?new=1", module: "notes", keywords: "write jot", shortcut: "shift+n n", group: "create" },
  { id: "mail.compose", label: "New mail", href: "/mail?box=focus&compose=1", module: "mail", keywords: "compose email write message", shortcut: "shift+m n", group: "create" },
  { id: "mail.sent", label: "Sent mail", href: "/mail?folder=sent", module: "mail", keywords: "outbox", shortcut: "shift+m s" },
  { id: "mail.drafts", label: "Mail drafts", href: "/mail?folder=drafts", module: "mail", shortcut: "shift+m d" },
  { id: "reminders.test-whatsapp", label: "Send test WhatsApp message", href: "settings:notifications.channels", module: "reminders", shortcut: "shift+r t" },
  { id: "reminders.new", label: "New reminder", href: "/reminders?new=1", module: "reminders", keywords: "remind me alert", shortcut: "shift+r n", group: "create" },
];
