// Owned by milestone "11 · Reminders" (VITA-136). S: due today + next 2. M: + next 10 (scrolls) and
// quick add. L: today as a small timeline. The whole tile opens /reminders.
import Link from "next/link";
import type { WidgetDef, WidgetProps } from "./types";
import { Chip } from "@/components/ui/primitives";
import { ScrollArea } from "@/components/ui/layout";
import { WidgetQuickAdd } from "@/components/reminders/WidgetQuickAdd";
import { ChannelIcons } from "@/components/reminders/ChannelIcon";
import { listReminders, reminderKpis, todayTimeline, type ReminderView } from "@/server/reminders/service";
import { getTimeZone } from "@/server/notify/prefs";
import { zonedParts } from "@/server/reminders/lib/time";
import { cn } from "@/lib/cn";

function Row({ r }: { r: ReminderView }) {
  return (
    <Link href={`/reminders/${r.id}`} className="hover:text-text flex items-baseline gap-2 text-[13px] no-underline">
      <span className={cn("shrink-0 font-mono text-[11px]", r.group === "overdue" ? "text-accent" : "text-muted")}>
        {r.group === "today" || r.group === "overdue" ? r.time : r.whenText}
      </span>
      <span className="min-w-0 truncate">{r.title}</span>
      <ChannelIcons channels={r.channels} size={12} className="text-faint ml-auto self-center" />
    </Link>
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
    <div className="group bg-card border-border text-text hover:bg-card-hover hover:border-border-strong relative flex h-full min-w-0 flex-col gap-5 rounded-[24px] border p-7 transition-[background,border-color,transform] duration-200 ease-out hover:-translate-y-0.5">
      <Link href="/reminders" className="absolute inset-0 rounded-[24px]" aria-label="Open Reminders" />
      <div className="pointer-events-none flex flex-wrap items-center justify-between gap-2">
        <span className="lbl">Reminders</span>
        {k.overdue > 0 && <Chip tone="accent">{k.overdue} overdue</Chip>}
      </div>
      <div className="pointer-events-none flex flex-col gap-1.5">
        <span className="big text-[56px]">{k.dueToday}</span>
        <span className="text-muted">due today</span>
      </div>

      {size === "L" && (
        <div className="pointer-events-none flex flex-col gap-2" aria-label="Today">
          <div className="bg-line relative h-1.5 rounded-[3px]">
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
          <div className="text-faint flex justify-between font-mono text-[10px]">
            <span>06</span>
            <span>12</span>
            <span>18</span>
            <span>24</span>
          </div>
        </div>
      )}

      {size === "L" && (
        <List maxHeight={132} label="Today's reminders">
          {timeline.length === 0 && <span className="text-muted text-[13px]">Nothing else today.</span>}
          {timelineList.map((t, i) => (
            <Link
              key={i}
              href={`/reminders/${t.id}`}
              className={cn(
                "hover:text-text flex items-baseline gap-2 text-[13px] no-underline",
                t.past && "text-muted",
              )}
            >
              <span className="text-muted shrink-0 font-mono text-[11px]">{t.time}</span>
              <span className="min-w-0 truncate">{t.title}</span>
              <ChannelIcons channels={t.channels} size={12} className="text-faint ml-auto self-center" />
            </Link>
          ))}
        </List>
      )}

      {size !== "L" && (
        <List maxHeight={size === "S" ? 60 : 132} label="Next reminders">
          {shown.length === 0 && <span className="text-muted text-[13px]">No reminders. Add one.</span>}
          {shown.map((r) => (
            <Row key={r.id} r={r} />
          ))}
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
