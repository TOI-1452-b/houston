// Reminders page (VITA-136, VITA-149): quick add in the title row, one summary line, at most one
// channel banner above the list, grouped list on the left, detail panel on the right.
import { SettingsLink } from "@/components/settings/SettingsLink";
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { getReminder, listReminders, reminderKpis, type ReminderView } from "@/server/reminders/service";
import { getChannelStatus, getPrefs, type Channel, type ChannelStatus } from "@/server/notify/prefs";
import { QuickAdd } from "./QuickAdd";
import { ReminderList } from "./ReminderList";
import { CHANNEL_SETTINGS, ReminderDetail } from "./ReminderDetail";
import { LiveRefresh } from "./LiveRefresh";
import { CHANNEL_NAME } from "./ChannelIcon";
import { UndoToast } from "./undo-delete";

const ORDER: Channel[] = ["whatsapp", "telegram", "mail"];

function joinNames(names: string[]) {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
}

/**
 * One sentence for all reminders that use a channel which can't send (ux-rules 5.2). Null when
 * every channel in use works.
 */
function channelBanner(
  list: ReminderView[],
  status: Record<Channel, ChannelStatus>,
): { text: string; action: string } | null {
  const used = new Set(list.filter((r) => r.group !== "done" && !r.paused).flatMap((r) => r.channels));
  const broken = ORDER.filter((c) => used.has(c) && !status[c].ready);
  if (!broken.length) return null;
  const names = joinNames(broken.map((c) => CHANNEL_NAME[c]));
  const plural = broken.length > 1;
  const unconfigured = broken.every((c) => !status[c].configured);
  const disabled = broken.every((c) => status[c].configured && !status[c].enabled);
  const state = unconfigured
    ? `${plural ? "aren't" : "isn't"} set up yet`
    : disabled
      ? `${plural ? "are" : "is"} turned off`
      : `${plural ? "aren't" : "isn't"} ready`;
  const mailFallback = !broken.includes("mail") && status.mail.ready;
  const effect = mailFallback ? "so those reminders go out by email instead" : "so those reminders only appear here";
  return { text: `${names} ${state}, ${effect}.`, action: disabled ? "Turn on" : "Set up" };
}

function summaryLine(k: { overdue: number; dueToday: number; scheduled: number; deliveryRate: number | null }) {
  const counts =
    k.overdue || k.dueToday
      ? [k.overdue ? `${k.overdue} overdue` : null, k.dueToday ? `${k.dueToday} due today` : null]
          .filter(Boolean)
          .join(", ")
      : "Nothing due today";
  const first = `${counts}, ${k.scheduled} scheduled`;
  return k.deliveryRate == null ? first : `${first}, ${k.deliveryRate}% delivered in the last 30 days`;
}

export async function RemindersScreen({ selectedId, isNew }: { selectedId?: number; isNew?: boolean }) {
  const now = new Date();
  const [kpis, list, status, prefs] = await Promise.all([
    reminderKpis(now),
    listReminders({ status: "all" }, now),
    getChannelStatus(),
    getPrefs(),
  ]);
  const sel = selectedId ?? list.find((r) => r.group !== "done")?.id ?? list[0]?.id ?? null;
  const detail = sel ? await getReminder(sel, now) : null;
  const timeZones =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["Europe/Berlin", "UTC"];
  const banner = channelBanner(list, status);
  // Where to go after deleting the selected reminder: the next open one.
  const open = list.filter((r) => r.group !== "done");
  const idx = open.findIndex((r) => r.id === sel);
  const nextId = (idx >= 0 ? (open[idx + 1] ?? open[idx - 1]) : open[0])?.id;
  const afterDeleteHref = nextId && nextId !== sel ? `/reminders/${nextId}` : "/reminders";

  return (
    <Shell crumbs={[{ label: "Reminders", href: "/reminders" }]}>
      <Page className="lg:h-full lg:min-h-0 lg:pb-6">
        <PageTitle title="Reminders" actions={<QuickAdd autoFocus={isNew} />} summary={summaryLine(kpis)} />
        <LiveRefresh />
        {banner && (
          <div
            role="status"
            className="border-accent/45 bg-card rounded-card flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border px-5 py-3 text-sm"
          >
            <span className="text-text-soft min-w-0 flex-1 text-pretty">{banner.text}</span>
            <SettingsLink
              to={CHANNEL_SETTINGS}
              className="text-text shrink-0 font-medium underline-offset-2 hover:underline"
            >
              {banner.action}
            </SettingsLink>
          </div>
        )}
        {/* Desktop: both cards fill the space under the title and scroll inside. Narrower: stacked. */}
        <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(320px,5fr)_minmax(0,7fr)]">
          <Card aria-label="Reminders" className="min-h-0 px-5 py-5">
            <ReminderList items={list} selectedId={sel} />
          </Card>
          <Card aria-label="Reminder detail" className="min-h-0 overflow-hidden p-0">
            {detail ? (
              <ReminderDetail
                key={detail.reminder.id}
                detail={detail}
                status={status}
                quiet={{ start: prefs.quietStart, end: prefs.quietEnd }}
                timeZones={timeZones}
                afterDeleteHref={afterDeleteHref}
              />
            ) : (
              <EmptyState
                className="px-7"
                text={
                  selectedId
                    ? "This reminder doesn't exist any more. Pick another one from the list."
                    : "Nothing here yet. Type a reminder into the field at the top, for example \u201ctomorrow at 9 call the bank\u201d."
                }
              />
            )}
          </Card>
        </div>
      </Page>
      <UndoToast />
    </Shell>
  );
}
