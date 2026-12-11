// Shared notification service. Other modules call:
//   await notify({ type: "urgent_news", title, body, link: "/news?item=3", key: "urgent_news:3" })
// The channel comes from Settings › Notifications (one channel per type), quiet hours hold the send,
// `key` makes it idempotent. Delivery happens in the worker (reminders module).
import { createHash } from "node:crypto";
import type { NotifyAction } from "@/db/schema";
import { enqueue, processQueue, sendNow } from "./queue";
import { getChannelStatus, getPrefs, getTimeZone, NOTIFY_TYPES, type Channel, type NotifyType } from "./prefs";
import { quietHoursEnd } from "@/server/reminders/lib/time";

export { sendNow, processQueue };
export * from "./prefs";

export type NotifyInput = {
  type: NotifyType | "message";
  title: string;
  body?: string;
  /** Privacy text used on WhatsApp/Telegram when "Short content" is on. Defaults to the type name. */
  shortText?: string;
  /** Relative ("/projects/3") or absolute deep link. */
  link?: string;
  /** Idempotency key: the same key is never sent twice. */
  key?: string;
  /** Overrides the channel chosen in Settings › Notifications. */
  channel?: Channel;
  taskId?: number;
  projectId?: number;
  actions?: NotifyAction[];
  /** When to send (default now). */
  at?: Date;
  /** Ignore quiet hours. */
  urgent?: boolean;
};

export type NotifyResult = { queued: { channel: Channel; id: number }[]; skipped?: string };

export async function notify(input: NotifyInput): Promise<NotifyResult> {
  const prefs = await getPrefs();
  const choice = input.channel ?? (input.type === "message" ? "mail" : prefs.matrix[input.type as NotifyType] ?? "mail");
  if (choice === "off") return { queued: [], skipped: `${input.type} notifications are off` };
  const status = await getChannelStatus();
  let channel: Channel = choice;
  if (!status[channel].ready) {
    if (channel !== "mail" && status.mail.ready) channel = "mail";
    else return { queued: [], skipped: `${channel} is not set up` };
  }
  const tz = await getTimeZone();
  const at = input.at ?? new Date();
  const scheduledFor = input.urgent ? at : quietHoursEnd(at, tz, prefs.quietStart, prefs.quietEnd);
  const key =
    input.key ??
    `${input.type}:${createHash("sha1")
      .update(`${input.title}|${input.body ?? ""}|${Math.floor(at.getTime() / 60000)}`)
      .digest("hex")
      .slice(0, 16)}`;
  const id = await enqueue({
    key: `${key}:${channel}`,
    type: input.type,
    channel,
    title: input.title,
    body: input.body ?? null,
    shortText: input.shortText ?? NOTIFY_TYPES.find((t) => t.id === input.type)?.label ?? "New notification",
    link: input.link ?? null,
    taskId: input.taskId ?? null,
    projectId: input.projectId ?? null,
    actions: input.actions ?? null,
    scheduledFor,
  });
  return id ? { queued: [{ channel, id }] } : { queued: [], skipped: "already sent (same key)" };
}
