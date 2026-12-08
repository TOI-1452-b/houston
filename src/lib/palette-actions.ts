import type { ModuleId } from "./modules";

/** ⌘K "Actions" group. Modules add their actions here (one line each). */
export type PaletteAction = { label: string; href: string; module?: ModuleId; keywords?: string };

export const PALETTE_ACTIONS: PaletteAction[] = [
  { label: "Edit dashboard", href: "/?edit=1", keywords: "widgets layout" },
  { label: "Keyboard shortcuts", href: "#shortcuts", keywords: "keys help hotkeys ?" },
  { label: "Change time zone", href: "/settings#profile" },
  { label: "Rotate MCP token", href: "/settings#mcp", keywords: "claude desktop" },
  { label: "Voice briefing settings", href: "/settings#voice", module: "assistant", keywords: "mic speak read aloud" },
  { label: "New task", href: "/projects?new=1", module: "projects" },
  { label: "New calendar event", href: "/calendar?new=1", module: "calendar", keywords: "meeting appointment" },
  { label: "Connect calendar", href: "/calendar?connect=1", module: "calendar", keywords: "google microsoft outlook icloud proton" },
  { label: "Upload PDF", href: "/reading?upload=1", module: "reading" },
  { label: "Add RSS source", href: "/assistant#sources", module: "news" },
  { label: "New note", href: "/notes?new=1", module: "notes", keywords: "write jot" },
  { label: "Compose mail", href: "/mail?box=focus&compose=1", module: "mail", keywords: "email write new message" },
  { label: "Send test WhatsApp message", href: "/settings#notifications", module: "reminders" },
  { label: "New reminder", href: "/reminders?new=1", module: "reminders", keywords: "remind me alert" },
];
