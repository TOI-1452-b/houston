// Owned by milestone "9 · Mail". ⌘K search results for Mail: people (chats) and mails.
import { listConversations } from "@/server/mail/conversations";
import { hasSearchableText, listMail } from "@/server/mail/list";
import type { SearchProvider, SearchResult } from "./types";

export const mailSearch: SearchProvider = {
  module: "mail",
  async search(q) {
    const text = q.trim();
    // `%%`, `''`, `\\`: nothing a name or mail could be found by.
    if (text.length < 2 || !hasSearchableText(text)) return [];
    const [people, mails] = await Promise.all([
      listConversations({ q: text, peopleOnly: false, limit: 4 }).catch(() => []),
      listMail({ q: text, limit: 6 }).catch(() => ({ rows: [] })),
    ]);
    const out: SearchResult[] = people.map((c) => ({
      id: `mail-chat-${c.id}`,
      title: c.title,
      subtitle: c.lastText,
      href: `/mail/chat/${c.id}`,
      group: "People",
    }));
    for (const m of mails.rows)
      out.push({
        id: `mail-thread-${m.threadId}`,
        title: m.subject || "(no subject)",
        subtitle: `${m.fromMe ? "You" : m.fromName || m.fromAddress} · ${m.snippet}`,
        href: `/mail?thread=${m.threadId}&q=${encodeURIComponent(text)}`,
        group: "Mail",
      });
    return out;
  },
};
