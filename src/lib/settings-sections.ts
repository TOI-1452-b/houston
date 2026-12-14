// Settings modal registry: groups, sections and the rows inside them. Used by the modal's side
// list and search, the ⌘K "In settings" group, deep links (`?settings=<section>.<row>`) and the
// redirects from the old /settings#anchor, /mail/settings#anchor and /assistant#anchor URLs.
// A row's `anchor` is the DOM id the section renders for it (scrolled to and highlighted).
import type { ModuleId } from "./modules";

export type SettingsRow = { id: string; label: string; hint?: string; anchor: string };
export type SettingsSectionDef = {
  id: string;
  name: string;
  hint: string;
  group: "general" | "accounts" | "modules";
  icon: string;
  /** Shown only while this module is on. */
  module?: ModuleId;
  rows: SettingsRow[];
};

const row = (section: string, id: string, label: string, hint?: string, anchor?: string): SettingsRow => ({
  id,
  label,
  hint,
  anchor: anchor ?? `${section}-${id}`,
});

export const SETTINGS_GROUPS = [
  { id: "general", label: "General" },
  { id: "accounts", label: "Accounts and keys" },
  { id: "modules", label: "Modules" },
] as const;

export const SETTINGS_SECTIONS: SettingsSectionDef[] = [
  {
    id: "profile",
    name: "Profile",
    hint: "name, time zone, language",
    group: "general",
    icon: "user",
    rows: [
      row("profile", "name", "Name", "Used in the greeting"),
      row("profile", "email", "Email address", "Sign-in and verification"),
      row("profile", "timezone", "Time zone"),
      row("profile", "language", "Language"),
      row("profile", "date-format", "Date format"),
      row("profile", "week-start", "Week starts on"),
    ],
  },
  {
    id: "notifications",
    name: "Notifications",
    hint: "email, WhatsApp, Telegram",
    group: "general",
    icon: "bell",
    rows: [
      row("notifications", "matrix", "What to send where", "Reminders, urgent news, morning digest"),
      row("notifications", "digest", "Morning digest time", "When the daily nudge is sent"),
      row("notifications", "channels", "Channels", "WhatsApp, Telegram, email"),
      row("notifications", "timing", "Quiet hours", "Quiet hours, short messages"),
    ],
  },
  {
    id: "voice",
    name: "Voice briefing",
    hint: "categories, voice",
    group: "general",
    icon: "voice",
    rows: [
      row("voice", "prompt", "Briefing prompt"),
      row("voice", "categories", "Categories", "What the briefing covers"),
      row("voice", "engine", "Voice engine and voice", "Browser or OpenAI TTS"),
      row("voice", "recent", "Recent briefings"),
    ],
  },
  {
    id: "shortcuts",
    name: "Keyboard shortcuts",
    hint: "keys, ⌘K launcher",
    group: "general",
    icon: "keyboard",
    rows: [
      row("shortcuts", "list", "All shortcuts", "Change, reset or turn off"),
      row("shortcuts", "reset", "Reset all shortcuts"),
    ],
  },
  {
    id: "modules",
    name: "Dashboard and modules",
    hint: "dashboard, delete data",
    group: "general",
    icon: "layout",
    rows: [
      row("modules", "list", "Modules", "On while their widget is on the dashboard"),
      row("modules", "delete", "Delete module data"),
    ],
  },
  {
    id: "connections",
    name: "Connections",
    hint: "Google, Microsoft, iCloud, Proton accounts",
    group: "accounts",
    icon: "link",
    rows: [
      row("connections", "accounts", "Connected accounts", "Calendar and mail access"),
      row("connections", "setup-google", "Google sign-in setup", "One-time app registration", "setup-google"),
      row("connections", "setup-microsoft", "Microsoft sign-in setup", "One-time app registration", "setup-microsoft"),
    ],
  },
  {
    id: "hermes",
    name: "Hermes agents",
    hint: "agent runtime, API key, profiles",
    group: "accounts",
    icon: "bot",
    rows: [
      row("hermes", "connection", "Hermes connection", "Address, API_SERVER_KEY, test"),
      row("hermes", "profiles", "Profile keys", "Keys for named agents (/p/<profile>/)"),
      row("hermes", "link2", "Houston in Hermes", "MCP config for ~/.hermes/config.yaml"),
    ],
  },
  {
    id: "email",
    name: "Email and API keys",
    hint: "SMTP, Anthropic",
    group: "accounts",
    icon: "key",
    rows: [
      row("email", "smtp", "Outgoing email (SMTP)", "Sign-in links, notifications"),
      row("email", "anthropic", "Anthropic API key", "Urgency scoring and summaries"),
    ],
  },
  {
    id: "mcp",
    name: "Claude and MCP",
    hint: "token, config, recent calls",
    group: "accounts",
    icon: "plug",
    rows: [
      row("mcp", "token", "Access token"),
      row("mcp", "config", "Client config", "Claude Desktop, Claude Code"),
      row("mcp", "tools", "MCP tools"),
      row("mcp", "activity", "Recent calls", "What Claude did today"),
    ],
  },
  {
    id: "security",
    name: "Security",
    hint: "password, sessions",
    group: "accounts",
    icon: "shield",
    rows: [
      row("security", "password", "Password"),
      row("security", "two-factor", "Two-factor authentication"),
      row("security", "passkeys", "Passkeys"),
      row("security", "sessions", "Active sessions"),
    ],
  },
  {
    id: "news",
    name: "News and urgency",
    hint: "rules, boost, mute, AI scoring, budget, sources",
    group: "modules",
    icon: "news",
    module: "news",
    rows: [
      row("news", "rules", "Rules", "Boost and mute keywords", "news-rules"),
      row("news", "ai", "AI scoring", "Prompt, threshold, model, budget", "news-ai"),
      row("news", "preview", "Preview", "What would be urgent in the last 24 h", "news-preview"),
      row("news", "sources", "Sources", "RSS feeds and fetch interval", "news-sources"),
    ],
  },
  {
    id: "mail",
    name: "Mail",
    hint: "mailboxes, boxes, sending",
    group: "modules",
    icon: "mail",
    module: "mail",
    rows: [
      row("mail", "mailboxes", "Mailboxes", "Accounts, signatures, sync", "mailboxes"),
      row("mail", "personal", "Personal filter", "Only mail from people", "personal"),
      row("mail", "smart", "Smart boxes", "Rule-based boxes", "smart"),
      row("mail", "ai", "Prompt boxes", "Boxes sorted by a prompt", "ai"),
      row("mail", "view", "Sorting and chat view", undefined, "view"),
      row("mail", "sending", "Sending", "Undo send, send later", "sending"),
    ],
  },
  {
    id: "calendar",
    name: "Calendar",
    hint: "new events, work hours, blockers",
    group: "modules",
    icon: "calendar",
    module: "calendar",
    rows: [
      row("calendar", "targets", "Where new events go", "Default calendar and time rules", "target-rules"),
      row("calendar", "work-hours", "Work hours and view", "Week numbers, second time zone", "calendar-prefs"),
      row("calendar", "blockers", "Busy blockers", "Mirror busy times between calendars", "blockers"),
    ],
  },
  {
    id: "storage",
    name: "Storage",
    hint: "PDFs in RustFS",
    group: "modules",
    icon: "storage",
    rows: [row("storage", "usage", "Storage used"), row("storage", "max-upload", "Largest upload")],
  },
];

export const DEFAULT_SECTION = "profile";
export const SETTINGS_PARAM = "settings";

export type SettingsTarget = { section: string; row?: string };

export const sectionById = (id: string) => SETTINGS_SECTIONS.find((s) => s.id === id);

/** Old page anchors (/settings#x, /mail/settings#x, /assistant#x) → modal targets. */
const LEGACY: Record<string, string> = {
  keys: "email.anthropic",
  "anthropic-key": "email.anthropic",
  "setup-google": "connections.setup-google",
  "setup-microsoft": "connections.setup-microsoft",
  urgency: "news.rules",
  rules: "news.rules",
  sources: "news.sources",
  mailboxes: "mail.mailboxes",
  personal: "mail.personal",
  smart: "mail.smart",
  ai: "mail.ai",
  view: "mail.view",
  sending: "mail.sending",
};

/** "news.rules", "news", "#urgency", "mailboxes" → { section, row }; unknown → null. */
export function parseSettingsTarget(raw: string | null | undefined): SettingsTarget | null {
  if (!raw) return null;
  const v = raw.replace(/^#/, "").trim();
  if (!v) return null;
  const mapped = LEGACY[v] ?? v;
  const [sectionId, rowId] = mapped.split(".");
  const section = sectionById(sectionId);
  if (!section) return null;
  return { section: section.id, row: rowId && section.rows.some((r) => r.id === rowId) ? rowId : undefined };
}

export const targetString = (t: SettingsTarget) => (t.row ? `${t.section}.${t.row}` : t.section);

/** `path?…&settings=target` (without the param when target is null; bare `settings` for ""). */
export function urlWithSettings(pathname: string, search: string, target: string | null): string {
  const q = new URLSearchParams(search);
  q.delete(SETTINGS_PARAM);
  let qs = q.toString();
  if (target !== null) {
    const part = target ? `${SETTINGS_PARAM}=${encodeURIComponent(target)}` : SETTINGS_PARAM;
    qs = qs ? `${qs}&${part}` : part;
  }
  return `${pathname}${qs ? `?${qs}` : ""}`;
}

/**
 * Link that opens the settings modal at a section/row ("" = no particular section). `base` is the
 * page behind the modal: server-side links (MCP, emails, API errors) open it over the overview.
 */
export function settingsHref(target = "", base = "/"): string {
  const [path, query = ""] = base.split("?");
  return urlWithSettings(path, query, target);
}

/** Search over section and row labels (and hints). */
export function searchSettings(query: string, sections: SettingsSectionDef[] = SETTINGS_SECTIONS) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const fits = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const out: { section: SettingsSectionDef; row?: SettingsRow }[] = [];
  for (const s of sections) {
    if (fits(`${s.name} ${s.hint}`)) out.push({ section: s });
    for (const r of s.rows) if (fits(`${r.label} ${r.hint ?? ""} ${s.name}`)) out.push({ section: s, row: r });
  }
  return out;
}
