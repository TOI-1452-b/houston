// Owned by milestone "9 · Mail" (VITA-128). Mail tile on the overview (design: Main.dc.html).
// Sizes (VITA-132): S = unread count; M = + box chips; L = + longest waiting and the next two.
import { Chip, EmptyState, Tile } from "@/components/ui/primitives";
import { Avatar } from "@/components/mail/bits";
import { since } from "@/components/mail/format";
import { listAccounts } from "@/server/mail/accounts";
import { mailStats } from "@/server/mail/stats";
import type { WidgetDef, WidgetProps } from "./types";

async function MailTile({ size }: WidgetProps) {
  const accounts = await listAccounts();
  if (!accounts.length) {
    return (
      <Tile href="/mail/settings#mailboxes" className="h-full">
        <span className="lbl">Mail</span>
        <EmptyState text="Connect your first mailbox." action={<span className="bg-text text-ground w-fit rounded-full px-3.5 py-1.5 text-[13px] font-medium">Connect mailbox</span>} />
      </Tile>
    );
  }
  const s = await mailStats();
  // Waiting + prompt boxes + Newsletters + Receipts (Focus is the big number, Everything is noise).
  const chips = s.boxes.filter((b) => b.key !== "focus" && b.key !== "everything").map((b) => ({ name: b.kind === "prompt" ? `✦ ${b.name}` : b.key === "waiting" ? "Waiting" : b.name, n: b.count }));
  const w = s.longestWaiting;
  return (
    <Tile href="/mail" className="h-full" aria-label={`Mail: ${s.unreadFocus} unread in Focus`}>
      <div className="flex items-center justify-between gap-2">
        <span className="lbl">Mail</span>
        {s.waitingOnMe > 0 && <Chip tone="accent">{s.waitingOnMe} waiting on you</Chip>}
      </div>
      <div className="flex items-baseline gap-2.5">
        <span className="big" style={{ fontSize: size === "S" ? 56 : 64 }}>
          {s.unreadFocus}
        </span>
        <span className="text-muted text-[13px]">
          unread in Focus
          {s.personalFilter && (
            <>
              <br />
              only mail to you personally
            </>
          )}
        </span>
      </div>
      {size !== "S" && chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.slice(0, size === "M" ? 3 : 6).map((b) => (
            <span key={b.name} className="bg-inner text-text-soft inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs">
              {b.name}
              <span className="text-muted font-mono text-[11px]">{b.n}</span>
            </span>
          ))}
        </div>
      )}
      {(size === "L" || size === "XL") && w && (
        <div className="bg-inner mt-auto flex items-center gap-2.5 rounded-[14px] px-3.5 py-3">
          <Avatar name={w.name} color={w.avatarColor} size={28} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13px]">
              {w.name} <span className="text-muted">· longest waiting</span>
            </span>
            <span className="text-muted truncate text-xs">{w.lastLine}</span>
          </span>
          <span className="text-muted shrink-0 font-mono text-[11px]">{since(w.since)}</span>
        </div>
      )}
      {(size === "L" || size === "XL") &&
        s.waiting.slice(1, 3).map((x) => (
          <div key={x.threadId} className="flex items-center gap-2.5 px-1 text-[13px]">
            <Avatar name={x.name} color={x.avatarColor} size={22} />
            <span className="min-w-0 flex-1 truncate">
              {x.name} <span className="text-muted">· {x.subject}</span>
            </span>
            <span className="text-muted shrink-0 font-mono text-[11px]">{since(x.since)}</span>
          </div>
        ))}
    </Tile>
  );
}

export const mailWidget: WidgetDef = {
  id: "mail",
  module: "mail",
  title: "Mail",
  description: "Unread in Focus, who is waiting on you, your boxes.",
  sizes: ["S", "M", "L"],
  needs: "a connected mailbox (Gmail, Outlook, iCloud or Proton)",
  component: (p) => <MailTile {...p} />,
};
