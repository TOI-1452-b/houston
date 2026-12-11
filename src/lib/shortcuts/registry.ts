// Every action the launcher and the shortcut engine know (docs/shortcuts.md): navigation to each
// module, the ⌘K actions from src/lib/palette-actions.ts, and the four fixed shortcuts.
import { MODULES, type ModuleId } from "@/lib/modules";
import { PALETTE_ACTIONS } from "@/lib/palette-actions";
import { FIXED_KEYS, type PageKey } from "./match";
import { parseShortcut, type Step } from "./keys";

export type ActionGroup = "General" | "Navigation" | "Create" | "Module actions" | "Settings";
export const GROUP_ORDER: ActionGroup[] = ["General", "Navigation", "Create", "Module actions", "Settings"];

export type ShortcutAction = {
  id: string;
  label: string;
  group: ActionGroup;
  /** Hidden while this module is off. */
  module?: ModuleId;
  /** What the action belongs to, for the cheat sheet columns ("Mail", "General"). */
  scope: string;
  keywords?: string;
  /** Default keys; null = no default. */
  defaultKeys: Step[] | null;
  /** Fixed shortcuts can't be changed or turned off. */
  locked?: boolean;
  /** Where it goes: a path, `settings:<target>`, or `#launcher`, `#search`, `#shortcuts`. */
  href: string;
  pick?: "project";
};

/** Shift + this letter starts a module's shortcuts. */
export const MODULE_LEADERS: Record<string, { letter: string; scope: string }> = {
  overview: { letter: "o", scope: "Overview" },
  mail: { letter: "m", scope: "Mail" },
  calendar: { letter: "c", scope: "Calendar" },
  projects: { letter: "p", scope: "Projects" },
  notes: { letter: "n", scope: "Notes" },
  reminders: { letter: "r", scope: "Reminders" },
  reading: { letter: "b", scope: "Reading" },
  news: { letter: "f", scope: "News" },
  settings: { letter: "s", scope: "Settings" },
};
const scopeOfLeader = (step: Step | undefined) => Object.values(MODULE_LEADERS).find((l) => step === `shift+${l.letter}`)?.scope;

const NAV_LABEL: Partial<Record<ModuleId, string>> = { mail: "Go to inbox" };

function build(): ShortcutAction[] {
  const out: ShortcutAction[] = [
    { id: "core.launcher", label: "Open the launcher", group: "General", scope: "General", defaultKeys: FIXED_KEYS["core.launcher"], locked: true, href: "#launcher", keywords: "command palette search" },
    { id: "core.search", label: "Search everything", group: "General", scope: "General", defaultKeys: FIXED_KEYS["core.search"], locked: true, href: "#search", keywords: "find" },
    { id: "nav.overview", label: "Go to overview", group: "Navigation", scope: "Overview", defaultKeys: ["shift+o", "g"], href: "/", keywords: "home dashboard" },
  ];
  for (const m of MODULES) {
    if (!m.href) continue;
    const leader = MODULE_LEADERS[m.id];
    out.push({
      id: `nav.${m.id}`,
      label: NAV_LABEL[m.id] ?? `Go to ${m.label.toLowerCase().startsWith("news") ? "news" : m.label.split(" & ")[0].toLowerCase()}`,
      group: "Navigation",
      module: m.id,
      scope: leader?.scope ?? m.label,
      defaultKeys: leader ? [`shift+${leader.letter}`, "g"] : null,
      href: m.href,
      keywords: [m.label, ...(m.keywords ?? [])].join(" "),
    });
  }
  for (const a of PALETTE_ACTIONS) {
    const keys = parseShortcut(a.shortcut);
    const fixed = FIXED_KEYS[a.id];
    out.push({
      id: a.id,
      label: a.label,
      group: fixed ? "General" : a.group === "create" ? "Create" : a.group === "settings" ? "Settings" : "Module actions",
      module: a.module,
      scope: fixed ? "General" : (scopeOfLeader(keys?.[0]) ?? (a.module ? MODULE_LEADERS[a.module]?.scope : undefined) ?? "General"),
      keywords: a.keywords,
      defaultKeys: fixed ?? keys,
      locked: !!fixed,
      href: a.href,
      pick: a.pick,
    });
  }
  return out;
}

export const SHORTCUT_ACTIONS: ShortcutAction[] = build();
export const actionById = (id: string) => SHORTCUT_ACTIONS.find((a) => a.id === id);

/** Actions whose module is on (or that belong to no module). */
export const activeActions = (active: Set<string>) => SHORTCUT_ACTIONS.filter((a) => !a.module || active.has(a.module));

/** Keys pages handle themselves (shown in the cheat sheet, warned about when recording). */
export const PAGE_KEYS: PageKey[] = [
  ...(
    [
      ["j", "Next conversation"],
      ["k", "Previous conversation"],
      ["e", "Archive"],
      ["r", "Reply"],
      ["a", "Reply all"],
      ["f", "Forward"],
      ["u", "Read / unread"],
      ["c", "Compose"],
      ["/", "Search mail"],
    ] as const
  ).map(([k, label]) => ({ path: "/mail", page: "Mail", keys: [k], label })),
  { path: "/mail", page: "Mail", keys: ["g", "i"], label: "Inbox" },
  { path: "/mail", page: "Mail", keys: ["g", "s"], label: "Sent" },
  { path: "/mail", page: "Mail", keys: ["g", "d"], label: "Drafts" },
  ...(
    [
      ["t", "Today"],
      ["d", "Day view"],
      ["w", "Week view"],
      ["m", "Month view"],
      ["left", "Previous"],
      ["right", "Next"],
      ["n", "New event"],
      ["/", "Search events"],
    ] as const
  ).map(([k, label]) => ({ path: "/calendar", page: "Calendar", keys: [k], label })),
  { path: "/", page: "Overview", keys: ["e"], label: "Edit dashboard" },
  { path: "*", page: "Everywhere", keys: ["v"], label: "Voice briefing" },
  { path: "*", page: "Everywhere", keys: ["esc"], label: "Close" },
];

export const pageKeysFor = (pathname: string) =>
  PAGE_KEYS.filter((p) => p.path === "*" || (p.path === "/" ? pathname === "/" : pathname === p.path || pathname.startsWith(p.path + "/")));
