// URL state of the chat list (shared by server pages and the client list).
export type ChatFilters = { people: boolean; unread: boolean; waiting: boolean; q: string | null };

export function parseChatFilters(sp: Record<string, string | string[] | undefined>): ChatFilters {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? null;
  };
  return { people: one("people") !== "0", unread: one("unread") === "1", waiting: one("waiting") === "1", q: one("q")?.trim() || null };
}

export function chatSearch(f: ChatFilters): string {
  const sp = new URLSearchParams();
  if (!f.people) sp.set("people", "0");
  if (f.unread) sp.set("unread", "1");
  if (f.waiting) sp.set("waiting", "1");
  if (f.q) sp.set("q", f.q);
  const s = sp.toString();
  return s ? `?${s}` : "";
}
