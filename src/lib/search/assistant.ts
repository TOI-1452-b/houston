// Owned by milestone "6 · Assistant & MCP". ⌘K search results for Assistant:
// urgency rules, sources, MCP tools and the voice briefing settings. `settings:` hrefs open the
// settings modal over the current page (see CommandPalette).
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { sources, urgencyRules } from "@/db/schema";
import type { SearchProvider, SearchResult } from "./types";

const STATIC: SearchResult[] = [
  {
    id: "assistant-voice",
    title: "Voice briefing settings",
    subtitle: "prompt, categories, voice",
    href: "settings:voice",
    group: "Assistant",
  },
  {
    id: "assistant-mcp",
    title: "MCP server & token",
    subtitle: "endpoint, rotate, Claude Desktop config",
    href: "settings:mcp",
    group: "Assistant",
  },
  {
    id: "assistant-rules",
    title: "Urgency engine",
    subtitle: "prompt, rules, threshold",
    href: "settings:news.rules",
    group: "Assistant",
  },
];

export const assistantSearch: SearchProvider = {
  module: "assistant",
  async search(q) {
    const needle = q.trim().toLowerCase();
    if (needle.length < 2) return [];
    const [rules, srcs] = await Promise.all([
      db.select().from(urgencyRules).orderBy(asc(urgencyRules.id)),
      db.select().from(sources).orderBy(asc(sources.name)),
    ]);
    const out: SearchResult[] = STATIC.filter((s) => `${s.title} ${s.subtitle}`.toLowerCase().includes(needle));
    for (const r of rules)
      if (`${r.name} ${r.matchTerms}`.toLowerCase().includes(needle))
        out.push({
          id: `rule-${r.id}`,
          title: r.name,
          subtitle: `Urgency rule · ×${r.weight}${r.active ? "" : " · off"}`,
          href: "settings:news.rules",
          group: "Rules",
        });
    for (const s of srcs)
      if (`${s.name} ${s.url}`.toLowerCase().includes(needle))
        out.push({
          id: `source-${s.id}`,
          title: s.name,
          subtitle: `Source · ${s.category}${s.active ? "" : " · paused"}`,
          href: "settings:news.sources",
          group: "Sources",
        });
    return out.slice(0, 8);
  },
};
