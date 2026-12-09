// Owned by milestone "9 · Mail" (VITA-128; presentation VITA-141). Mail tile on the overview (design: Main.dc.html).
// Sizes (VITA-132): S = unread count; M = + other boxes with unread mail; L = + longest waiting and the next two.
import { Chip, EmptyState } from "@/components/ui/primitives";
import { Tile } from "@/components/ui/tile";
import { Avatar } from "@/components/mail/bits";
import { since } from "@/components/mail/format";
import { mailAccountsCached, mailStatsCached } from "@/server/overview";
import type { WidgetDef, WidgetProps } from "./types";

async function MailTile({ size }: WidgetProps) {
  const accounts = await mailAccountsCached();
  if (!accounts.length) {
    return (
      <Tile href="/mail/settings#mailboxes" className="h-full" title="Mail">
        <EmptyState
          text="Connect your first mailbox."
          action={
            <span className="bg-text text-ground w-fit rounded-full px-3.5 py-1.5 text-[13px] font-medium">
              Connect mailbox
            </span>
          }
        />
      </Tile>
    );
  }
  const s = await mailStatsCached();
  // Other boxes with unread mail (Focus is the big number, Waiting is the badge, Everything is noise).
  const boxes = s.boxes.filter(
    (b) => b.key !== "focus" && b.key !== "everything" && b.key !== "waiting" && b.count > 0,
  );
  const w = s.longestWaiting;
  return (
    <Tile
      href="/mail"
      className="h-full"
      title="Mail"
      aria-label={`Mail: ${s.unreadFocus} unread in Focus, ${s.waitingOnMe} unanswered`}
      badge={s.waitingOnMe > 0 ? <Chip tone="accent">{s.waitingOnMe} unanswered</Chip> : undefined}
      value={s.unreadFocus}
      unit="unread in Focus"
      line={
        size !== "S" && boxes.length
          ? `Also unread: ${boxes
              .slice(0, size === "M" ? 2 : 4)
              .map((b) => `${b.name} ${b.count}`)
              .join(", ")}`
          : undefined
      }
    >
      {(size === "L" || size === "XL") && w && (
        <div className="mt-auto flex flex-col gap-2">
          <span className="text-muted text-[13px]">Waiting longest for your reply</span>
          {[{ ...w, subject: w.lastLine }, ...s.waiting.slice(1, 3)].map((x, i) => (
            <div
              key={x.threadId}
              className={
                i === 0
                  ? "bg-inner flex items-center gap-2.5 rounded-[14px] px-3 py-2.5"
                  : "flex items-center gap-2.5 px-3 text-[13px]"
              }
            >
              <Avatar name={x.name} color={x.avatarColor} size={i === 0 ? 28 : 22} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px]" title={x.name}>
                  {x.name}
                </span>
                <span className="text-muted truncate text-xs" title={x.subject}>
                  {x.subject}
                </span>
              </span>
              <span className="text-muted num shrink-0 text-[12px]">{since(x.since)}</span>
            </div>
          ))}
        </div>
      )}
    </Tile>
  );
}

export const mailWidget: WidgetDef = {
  id: "mail",
  module: "mail",
  title: "Mail",
  description: "Unread in Focus, who is waiting for your reply, your other boxes.",
  sizes: ["S", "M", "L"],
  needs: "a connected mailbox (Gmail, Outlook, iCloud or Proton)",
  component: (p) => <MailTile {...p} />,
};
