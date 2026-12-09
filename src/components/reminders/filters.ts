// List filters (VITA-149): one chip row for "when", a separate select for the channel (ux-rules 4.1).
export const WHEN_FILTERS = [
  { value: "all", label: "All" },
  { value: "today", label: "Today" },
  { value: "recurring", label: "Recurring" },
] as const;
export type WhenFilter = (typeof WHEN_FILTERS)[number]["value"];

export const CHANNEL_FILTERS = [
  { value: "", label: "Any channel" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram" },
  { value: "mail", label: "Email" },
] as const;

/** Reads `?f=` (also the old capitalised values like "Today" or "WhatsApp") and `?ch=`. */
export function readFilters(sp: URLSearchParams): { when: WhenFilter; channel: string } {
  const f = (sp.get("f") ?? "").toLowerCase();
  const legacyChannel = ["whatsapp", "telegram", "mail"].includes(f) ? f : "";
  const when = (WHEN_FILTERS.some((o) => o.value === f) ? f : "all") as WhenFilter;
  const ch = sp.get("ch") ?? legacyChannel;
  return { when, channel: CHANNEL_FILTERS.some((o) => o.value === ch) ? ch : "" };
}
