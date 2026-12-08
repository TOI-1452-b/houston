export const FILTERS = ["All", "Today", "Recurring", "WhatsApp", "Telegram", "Mail"] as const;
export type Filter = (typeof FILTERS)[number];
