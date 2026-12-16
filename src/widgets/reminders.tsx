// Owned by milestone "11 · Reminders" (VITA-136; presentation VITA-141). S: due today + next 2. M: + next 10
// (scrolls) and quick add. L: today as a small timeline with a now marker. The whole tile opens /reminders.
import Link from "next/link";
import type { WidgetDef, WidgetProps } from "./types";
import { Chip } from "@/components/ui/primitives";
import { TileTitle } from "@/components/ui/tile";
import { ScrollArea } from "@/components/ui/layout";
import { WidgetQuickAdd } from "@/components/reminders/WidgetQuickAdd";
import { ChannelIcons } from "@/components/reminders/ChannelIcon";
import { listReminders, reminderKpis, todayTimeline, type ReminderView } from "@/server/reminders/service";
import { getTimeZone } from "@/server/notify/prefs";
import { zonedParts } from "@/server/reminders/lib/time";
import { cn } from "@/lib/cn";

const CH: Record<string, string> = { whatsapp: "WhatsApp", telegram: "Telegram", mail: "mail" };
/** Channels are written out in the tooltip, not shown as codes on the row (ux-rules 3.6). */
const via = (title: string, c: string[]) =>
  c.length ? `${title}, via ${c.map((x) => CH[x] ?? x).join(" and ")}` : title;

function Row({
  href,
  time,
  title,
  channels,
  tone,
}: {
  href: string;
  time: string;
  title: string;
  channels: string[];
  tone?: "accent" | "muted";
}) {
  return (
    <Link
      href={href}
      title={via(title, channels)}
      className={cn(
        "hover:text-text grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2.5 text-[13px] no-underline",
        tone === "muted" && "text-muted",
      )}
    >
      <span className={cn("num shrink-0 font-mono text-[12px]", tone === "accent" ? "text-accent-text" : "text-muted")}>{time}</span>
      <span className="line-clamp-2 min-w-0 break-words">{title}</span>
      <ChannelIcons channels={channels} size={12} className="text-faint self-center" />
    </Link>
  );
}

function rowFor(r: ReminderView) {
  return (
    <Row
      key={r.id}
      href={`/reminders/${r.id}`}
      time={r.group === "today" || r.group === "overdue" ? r.time : r.whenText}
      title={r.title}
      channels={r.channels}
      tone={r.group === "overdue" ? "accent" : undefined}
    />
  );
}

/** Lists scroll inside the tile instead of being clipped (VITA-118); above the tile link so the wheel works. */
function List({ children, maxHeight, label }: { children: React.ReactNode; maxHeight: number; label: string }) {
  return (
    <div className="relative z-10 flex min-h-0 flex-col">
      <ScrollArea maxHeight={maxHeight} label={label}>
        <div className="flex flex-col gap-1.5">{children}</div>
      </ScrollArea>
    </div>
  );
}

async function RemindersTile({ size }: WidgetProps) {
  const now = new Date();
  const [k, list, tz] = await Promise.all([
    reminderKpis(now),
    listReminders({ status: "active", limit: 50 }, now),
    getTimeZone(),
  ]);
  const upcoming = list.filter((r) => !r.paused);
  const shown = upcoming.slice(0, size === "S" ? 2 : 10);
  const timeline = size === "L" ? await todayTimeline(now) : [];
  // What's next first, then what already went out today (scrolls).
  const timelineList = [...timeline.filter((t) => !t.past), ...timeline.filter((t) => t.past).reverse()];
  const np = zonedParts(now, tz);
  const nowPct = ((np.h * 60 + np.mi - 360) / (18 * 60)) * 100;

  return (
    <div data-card="" className="group bg-card border-border text-text hover:bg-card-hover hover:border-border-strong rounded-card relative flex h-full min-w-0 flex-col gap-4 border p-5 transition-[background-color,border-color] duration-150 ease-out">
      <Link href="/reminders" className="rounded-card absolute inset-0" aria-label="Open Reminders" />
      <div className="pointer-events-none flex shrink-0 items-center justify-between gap-3">
        <TileTitle>Reminders</TileTitle>
        {k.overdue > 0 && <Chip tone="accent">{k.overdue} overdue</Chip>}
      </div>
      <div className="big num pointer-events-none text-[40px]">
        {k.dueToday}
        <span className="text-muted ml-1.5 font-sans text-[15px] tracking-normal">due today</span>
      </div>

      {size === "L" && (
        <figure
          className="pointer-events-none m-0 flex flex-col gap-2"
          aria-label="Today's reminders from 06:00 to 24:00; the amber line is now"
        >
          <div className="bg-line relative h-1 rounded-full">
            {timeline.map((t, i) => {
              const p = zonedParts(new Date(t.at), tz);
              const pct = ((p.h * 60 + p.mi - 360) / (18 * 60)) * 100;
              if (pct < 0 || pct > 100) return null;
              return (
                <span
                  key={i}
                  title={`${t.time} ${t.title}`}
                  className={cn(
                    "absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full",
                    t.past ? "bg-faint" : "bg-text",
                  )}
                  style={{ left: `${pct}%` }}
                />
              );
            })}
            {nowPct >= 0 && nowPct <= 100 && (
              <span className="bg-accent absolute -top-1 h-3.5 w-0.5" style={{ left: `${nowPct}%` }} />
            )}
          </div>
          <div className="text-faint num flex justify-between font-mono text-[11px]">
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>24:00</span>
          </div>
          <figcaption className="text-muted text-[12px]">
            {timeline.length === 1 ? "1 reminder time today" : `${timeline.length} reminder times today`}, repeats included
            {nowPct >= 0 && nowPct <= 100 ? "; the amber line is now." : "."}
          </figcaption>
        </figure>
      )}

      {size === "L" && (
        <List maxHeight={132} label="Today's reminders">
          {timeline.length === 0 && <span className="text-muted text-[13px]">Nothing else today.</span>}
          {timelineList.map((t, i) => (
            <Row
              key={i}
              href={`/reminders/${t.id}`}
              time={t.time}
              title={t.title}
              channels={t.channels}
              tone={t.past ? "muted" : undefined}
            />
          ))}
        </List>
      )}

      {size !== "L" && (
        <List maxHeight={size === "S" ? 96 : 132} label="Next reminders">
          {shown.length === 0 && (
            <span className="text-muted text-[13px]">Nothing coming up. Add a reminder to get pinged.</span>
          )}
          {shown.map(rowFor)}
        </List>
      )}

      {size !== "S" && (
        <div className="mt-auto">
          <WidgetQuickAdd />
        </div>
      )}
    </div>
  );
}

export const remindersWidget: WidgetDef = {
  id: "reminders",
  module: "reminders",
  title: "Reminders",
  description: "Due today, what's next, quick add.",
  sizes: ["S", "M", "L"],
  needs: "nothing for mail (SMTP); WhatsApp (CallMeBot) or Telegram in Settings › Notifications are optional",
  component: (p) => <RemindersTile {...p} />,
};
