import type { ModuleId } from "@/lib/modules";

export type SearchResult = {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  group: string; // e.g. "Tasks", "Projects", "News", "Books"
};

export type SearchProvider = {
  module: ModuleId;
  search: (q: string) => Promise<SearchResult[]>;
};
