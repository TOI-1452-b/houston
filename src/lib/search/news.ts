// Owned by milestone "3 · News & urgent". ⌘K search results for News & urgent.
import { listNews, newsLink } from "@/server/news/queries";
import type { SearchProvider } from "./types";

export const newsSearch: SearchProvider = {
  module: "news",
  async search(q) {
    if (q.trim().length < 2) return [];
    const { items } = await listNews({ query: q, limit: 6 });
    return items.map((r) => ({
      id: `news-${r.id}`,
      title: r.title,
      subtitle: [r.source, r.score != null && r.reason !== "not scored" ? `score ${r.score}` : null].filter(Boolean).join(" · "),
      href: newsLink(r.id),
      group: "News",
    }));
  },
};
