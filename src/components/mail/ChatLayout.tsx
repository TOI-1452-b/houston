import { Panels } from "@/components/ui/layout";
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
    <Panels className="min-h-[560px] flex-1 grid-rows-[minmax(0,1fr)]">
      <div className="flex min-h-0 min-w-0 gap-px">
        <ChatList rows={rows} filters={filters} selected={selected} accountColors={accountColors} tz={tz} />
        {children}
      </div>
    </Panels>
  );
}
