import { ChatList } from "./ChatList";
import type { ChatFilters } from "./chat-params";
import type { ConvRow } from "@/server/mail/conversations";

/** Two-column chat layout: list + chat (or a placeholder). */
export function ChatLayout({
  rows,
  filters,
  selected,
  accountColors,
  tz,
  children,
}: {
  rows: ConvRow[];
  filters: ChatFilters;
  selected: number | null;
  accountColors: Record<number, string>;
  tz: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full min-h-[560px] gap-3 px-[clamp(12px,3vw,40px)] pt-4 pb-5">
      <ChatList rows={rows} filters={filters} selected={selected} accountColors={accountColors} tz={tz} />
      {children}
    </div>
  );
}
