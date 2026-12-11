// Owned by "11 · Reminders". Settings › Notifications (VITA-117, VITA-137).
import { NotificationsForm } from "@/components/reminders/NotificationsForm";
import { getSetting, hasSetting } from "@/lib/settings";
import { getChannelStatus, getNewsNotifyMode, getPrefs, getTimeZone, NOTIFY_TYPES, type ChannelError } from "@/server/notify/prefs";
import { digestFor } from "@/server/notify/scheduled";

export async function NotificationsSection() {
  const tz = await getTimeZone();
  const [prefs, status, errors, phone, hasApiKey, hasBotToken, botUsername, chatLabel, mailTo, smtpHost, resend, newsMode, digestPreview] =
    await Promise.all([
      getPrefs(),
      getChannelStatus(),
      getSetting<ChannelError[]>("notify.errors", []),
      getSetting<string | null>("whatsapp.phone", null),
      hasSetting("callmebot.apiKey"),
      hasSetting("telegram.botToken"),
      getSetting<string | null>("telegram.botUsername", null),
      getSetting<string | null>("telegram.chatLabel", null),
      getSetting<string | null>("notify.email", null),
      getSetting<string | null>("smtp.host", null),
      hasSetting("smtp.resendKey"),
      getNewsNotifyMode(),
      digestFor(new Date(), tz).catch(() => null),
    ]);
  return (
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
      smtpReady={!!smtpHost || resend}
      timeZone={tz}
      newsMode={newsMode}
      digestPreview={digestPreview}
    />
  );
}
