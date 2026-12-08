// Owned by milestone "5 · Reading". ⌘K search results for Reading: books (title, author) and highlights.
import { desc, eq, ilike, or } from "drizzle-orm";
import { db } from "@/db";
import { books, highlights } from "@/db/schema";
import type { SearchProvider } from "./types";

export const readingSearch: SearchProvider = {
  module: "reading",
  async search(q) {
    const term = q.trim();
    if (term.length < 2) return [];
    const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const [bs, hs] = await Promise.all([
      db
        .select({ id: books.id, title: books.title, author: books.author, pages: books.pages })
        .from(books)
        .where(or(ilike(books.title, like), ilike(books.author, like)))
        .orderBy(desc(books.pinned), desc(books.createdAt))
        .limit(6),
      db
        .select({ id: highlights.id, bookId: highlights.bookId, page: highlights.page, text: highlights.text, book: books.title })
        .from(highlights)
        .innerJoin(books, eq(books.id, highlights.bookId))
        .where(ilike(highlights.text, like))
        .orderBy(desc(highlights.createdAt))
        .limit(4),
    ]);
    return [
      ...bs.map((b) => ({
        id: `book-${b.id}`,
        title: b.title,
        subtitle: [b.author, b.pages ? `${b.pages} pages` : null].filter(Boolean).join(" · ") || undefined,
        href: `/reading?book=${b.id}`,
        group: "Books",
      })),
      ...hs.map((h) => ({
        id: `highlight-${h.id}`,
        title: h.text.length > 90 ? `${h.text.slice(0, 87)}…` : h.text,
        subtitle: `${h.book} · p. ${h.page}`,
        href: `/reading?book=${h.bookId}&page=${h.page}`,
        group: "Highlights",
      })),
    ];
  },
};
