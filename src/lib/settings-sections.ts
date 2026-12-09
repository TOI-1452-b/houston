// Settings page sections, used by the Settings side nav and the ⌘K "In settings" group.
export const SETTINGS_SECTIONS = [
  { id: "profile", name: "Profile", hint: "name, time zone, language" },
  { id: "email", name: "Email & API keys", hint: "SMTP, Anthropic" },
  { id: "connections", name: "Connections", hint: "Google, Microsoft, iCloud, Proton accounts" },
  { id: "notifications", name: "Notifications", hint: "email, WhatsApp, Telegram" },
  { id: "voice", name: "Voice briefing", hint: "categories, voice" },
  { id: "mcp", name: "Claude & MCP", hint: "token, config" },
  { id: "storage", name: "Storage", hint: "PDFs in RustFS" },
  { id: "modules", name: "Modules & data", hint: "dashboard, delete data" },
  { id: "security", name: "Security", hint: "password, sessions" },
] as const;
