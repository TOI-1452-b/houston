// Owned by "11 · Reminders". Settings › Notifications (VITA-117, VITA-137).
import { Card, CardHeader } from "@/components/ui/primitives";
import { NotificationsForm } from "@/components/reminders/NotificationsForm";
import { getSetting, hasSetting } from "@/lib/settings";
import { getChannelStatus, getPrefs, getTimeZone, NOTIFY_TYPES, type ChannelError } from "@/server/notify/prefs";

export async function NotificationsSection() {
  const [prefs, status, errors, phone, hasApiKey, hasBotToken, botUsername, chatLabel, mailTo, tz] = await Promise.all([
    getPrefs(),
    getChannelStatus(),
    getSetting<ChannelError[]>("notify.errors", []),
    getSetting<string | null>("whatsapp.phone", null),
    hasSetting("callmebot.apiKey"),
    hasSetting("telegram.botToken"),
    getSetting<string | null>("telegram.botUsername", null),
    getSetting<string | null>("telegram.chatLabel", null),
    getSetting<string | null>("notify.email", null),
    getTimeZone(),
  ]);
  return (
    <Card>
      <CardHeader title="Notifications" titleClassName="text-text" />
      <NotificationsForm
        prefs={prefs}
        types={NOTIFY_TYPES}
        status={status}
        errors={errors ?? []}
        phone={phone ?? ""}
        hasApiKey={hasApiKey}
        hasBotToken={hasBotToken}
        botUsername={botUsername}
        chatLabel={chatLabel}
        mailTo={mailTo ?? ""}
        timeZone={tz}
      />
    </Card>
  );
}
