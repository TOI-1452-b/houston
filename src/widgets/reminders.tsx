// Owned by milestone "11 · Reminders" (VITA-136). S: due today + next 2. M: + next 5 and
// quick add. L: today as a small timeline. The whole tile opens /reminders.
import Link from "next/link";
import type { WidgetDef, WidgetProps } from "./types";
import { Chip } from "@/components/ui/primitives";
import { WidgetQuickAdd } from "@/components/reminders/WidgetQuickAdd";
import { listReminders, reminderKpis, todayTimeline, type ReminderView } from "@/server/reminders/service";
import { getTimeZone } from "@/server/notify/prefs";
import { zonedParts } from "@/server/reminders/lib/time";
import { cn } from "@/lib/cn";

const CH: Record<string, string> = { whatsapp: "WA", telegram: "TG", mail: "Mail" };
const chs = (c: string[]) => c.map((x) => CH[x] ?? x).join(" · ");

function Row({ r }: { r: ReminderView }) {
  return (
    <span className="flex items-baseline gap-2 text-[13px]">
      <span className={cn("shrink-0 font-mono text-[11px]", r.group === "overdue" ? "text-accent" : "text-muted")}>
        {r.group === "today" || r.group === "overdue" ? r.time : r.whenText}
      </span>
      <span className="min-w-0 truncate">{r.title}</span>
      <span className="text-faint ml-auto shrink-0 font-mono text-[10px]">{chs(r.channels)}</span>
    </span>
  );
}

async function RemindersTile({ size }: WidgetProps) {
  const now = new Date();
  const [k, list, tz] = await Promise.all([reminderKpis(now), listReminders({ status: "active", limit: 50 }, now), getTimeZone()]);
  const upcoming = list.filter((r) => !r.paused);
  const shown = upcoming.slice(0, size === "S" ? 2 : 5);
  const timeline = size === "L" ? await todayTimeline(now) : [];
  // Show what's next plus the most recent past items, max 6.
  const nextUp = timeline.filter((t) => !t.past);
  const timelineList = [...timeline.filter((t) => t.past).slice(-Math.max(1, 6 - nextUp.length)), ...nextUp].slice(0, 6);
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
                  className={cn("absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full", t.past ? "bg-faint" : "bg-text")}
                  style={{ left: `${pct}%` }}
                />
              );
            })}
            {nowPct >= 0 && nowPct <= 100 && <span className="bg-accent absolute -top-1 h-3.5 w-0.5" style={{ left: `${nowPct}%` }} />}
          </div>
          <div className="text-faint flex justify-between font-mono text-[10px]">
            <span>06</span>
            <span>12</span>
            <span>18</span>
            <span>24</span>
          </div>
          <div className="flex max-h-[132px] flex-col gap-1.5 overflow-hidden">
            {timeline.length === 0 && <span className="text-muted text-[13px]">Nothing else today.</span>}
            {timelineList.map((t, i) => (
              <span key={i} className={cn("flex items-baseline gap-2 text-[13px]", t.past && "text-muted")}>
                <span className="text-muted shrink-0 font-mono text-[11px]">{t.time}</span>
                <span className="min-w-0 truncate">{t.title}</span>
                <span className="text-faint ml-auto shrink-0 font-mono text-[10px]">{chs(t.channels)}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {size !== "L" && (
        <div className="pointer-events-none flex flex-col gap-1.5">
          {shown.length === 0 && <span className="text-muted text-[13px]">No reminders. Add one.</span>}
          {shown.map((r) => (
            <Row key={r.id} r={r} />
          ))}
        </div>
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
  needs: "Optional: WhatsApp (CallMeBot) or Telegram in Settings › Notifications; mail works with SMTP.",
  component: (p) => <RemindersTile {...p} />,
};
