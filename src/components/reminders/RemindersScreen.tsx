// Reminders page (VITA-136): quick add in the header, KPI row, grouped list on the left,
// detail panel on the right (fixed header, own scroll area).
import { Shell } from "@/components/shell/Shell";
import { CardRow, Page, PageTitle } from "@/components/ui/layout";
import { Card, EmptyState, KpiCard } from "@/components/ui/primitives";
import { getReminder, listReminders, reminderKpis } from "@/server/reminders/service";
import { getChannelStatus, getPrefs } from "@/server/notify/prefs";
import { QuickAdd } from "./QuickAdd";
import { ReminderList } from "./ReminderList";
import { FILTERS, type Filter } from "./filters";
import { ReminderDetail } from "./ReminderDetail";
import { LiveRefresh } from "./LiveRefresh";

export async function RemindersScreen({ selectedId, filter, isNew }: { selectedId?: number; filter?: string; isNew?: boolean }) {
  const now = new Date();
  const [kpis, list, status, prefs] = await Promise.all([reminderKpis(now), listReminders({ status: "all" }, now), getChannelStatus(), getPrefs()]);
  const f: Filter = (FILTERS as readonly string[]).includes(filter ?? "") ? (filter as Filter) : "All";
  const sel = selectedId ?? list.find((r) => r.group !== "done")?.id ?? list[0]?.id ?? null;
  const detail = sel ? await getReminder(sel, now) : null;
  const timeZones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["Europe/Berlin", "UTC"];

  return (
    <Shell crumbs={[{ label: "Reminders", href: "/reminders" }]}>
      <Page>
        <PageTitle title="Reminders" actions={<QuickAdd autoFocus={isNew} />} />
        <LiveRefresh />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard label="overdue" value={<span className={kpis.overdue ? "text-accent" : undefined}>{kpis.overdue}</span>} accent={kpis.overdue > 0} />
          <KpiCard label="due today" value={kpis.dueToday} />
          <KpiCard label="scheduled" value={kpis.scheduled} />
          <KpiCard label="delivered · 30 days" value={<span className="text-ok">{kpis.deliveryRate == null ? "—" : `${kpis.deliveryRate}%`}</span>} />
        </div>
        <CardRow>
          <Card aria-label="Reminders" className="min-w-[300px] flex-[1_1_460px] px-5 py-5">
            <ReminderList items={list} selectedId={sel} filter={f} />
          </Card>
          <Card aria-label="Reminder detail" className="min-w-0 flex-[1_1_560px] p-0">
            {detail ? (
              <ReminderDetail
                key={`${detail.reminder.id}:${detail.reminder.updatedAt}:${detail.reminder.dueAt}`}
                detail={detail}
                status={status}
                quiet={{ start: prefs.quietStart, end: prefs.quietEnd }}
                timeZones={timeZones}
              />
            ) : (
              <EmptyState className="px-7" text={selectedId ? "This reminder doesn't exist (any more)." : "No reminder selected. Add one with the quick-add field."} />
            )}
          </Card>
        </CardRow>
      </Page>
    </Shell>
  );
}
