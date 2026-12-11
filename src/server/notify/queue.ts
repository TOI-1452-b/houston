// Outbound queue: idempotent enqueue (unique key), batching per channel, retry with
// backoff (3 tries), fallback to mail, CallMeBot rate limit. Used by the worker and by
// "send now" paths (test buttons, MCP). No "server-only": the worker imports it too.
import { and, eq, gt, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications, reminderDeliveries, reminders, type NotifyAction } from "@/db/schema";
import { absUrl, appUrl, getCallMeBotConfig, getSmtpConfig, getTelegramConfig } from "./config";
import { renderChat, renderMail, telegramButtons, type OutItem } from "./format";
import { actionPath, signAction } from "./links";
import { CHANNEL_LABEL, channelNotReadyMessage, clearChannelError, getChannelStatus, getPrefs, recordChannelError, type Channel } from "./prefs";
import { sendMail, sendTelegram, sendWhatsApp } from "./senders";
import { obsoleteReason, planBatches } from "./plan";

export const MAX_ATTEMPTS = 3;
const BACKOFF_MIN = [1, 5, 15];
/** CallMeBot allows only a few messages per minute. */
export const WHATSAPP_PER_MINUTE = 3;

export type NewNotification = {
  key: string;
  type: string;
  channel: Channel;
  title: string;
  body?: string | null;
  shortText?: string | null;
  link?: string | null;
  taskId?: number | null;
  projectId?: number | null;
  reminderId?: number | null;
  actions?: NotifyAction[] | null;
  scheduledFor?: Date;
  /** "sending" = claimed right away by the caller (sendNow), the worker never picks it up. */
  status?: "pending" | "sending";
};

/** A row stuck in "sending" this long was interrupted (crash); it is failed, never resent. */
const SENDING_TIMEOUT_MS = 10 * 60000;

type Row = typeof notifications.$inferSelect;

/** Insert once per key. Returns the new row id, or null when the key already exists. */
export async function enqueue(n: NewNotification): Promise<number | null> {
  const at = n.scheduledFor ?? new Date();
  const [row] = await db
    .insert(notifications)
    .values({ ...n, scheduledFor: at, nextAttemptAt: at })
    .onConflictDoNothing({ target: notifications.key })
    .returning({ id: notifications.id });
  return row?.id ?? null;
}

const toItem = (r: Row): OutItem => ({
  type: r.type,
  title: r.title,
  body: r.body,
  shortText: r.shortText,
  link: r.link ? absUrl(r.link) : null,
  actions: r.actions,
});

/** Sends one message for a batch of rows on one channel. Returns an external id. */
async function deliver(channel: Channel, rows: Row[]): Promise<string | null> {
  const prefs = await getPrefs();
  const items = rows.map(toItem);
  if (channel === "mail") {
    const cfg = await getSmtpConfig();
    if (!cfg) throw new NotReady("Mail is not set up (SMTP).");
    const done = rows.map((r) => {
      const a = r.actions?.[0];
      return a ? absUrl(actionPath(signAction({ k: a.kind, id: a.id, a: "done", occ: a.occ }))) : null;
    });
    await sendMail(cfg, renderMail(items, done, { appUrl: appUrl() }));
    return null;
  }
  if (channel === "whatsapp") {
    const cfg = await getCallMeBotConfig();
    if (!cfg) throw new NotReady("WhatsApp (CallMeBot) is not set up.");
    await sendWhatsApp(cfg, renderChat(items, { short: prefs.shortContent, style: "whatsapp", fallbackLink: absUrl(fallbackFor(rows)) }));
    return null;
  }
  const cfg = await getTelegramConfig();
  if (!cfg) throw new NotReady("Telegram is not linked.");
  const { messageId } = await sendTelegram(
    cfg,
    renderChat(items, { short: prefs.shortContent, style: "telegram", fallbackLink: absUrl(fallbackFor(rows)) }),
    telegramButtons(items, { short: prefs.shortContent, httpsLinks: appUrl().startsWith("https://") }),
  );
  return `${cfg.chatId}:${messageId}`;
}

class NotReady extends Error {}

async function syncDeliveries(rowIds: number[], status: string, attempts: number, text?: string) {
  if (!rowIds.length) return;
  await db
    .update(reminderDeliveries)
    .set({ status, attempts, ...(text ? { text } : {}) })
    .where(inArray(reminderDeliveries.notificationId, rowIds));
}

async function markSent(rows: Row[], externalId: string | null, now: Date) {
  const ids = rows.map((r) => r.id);
  await db
    .update(notifications)
    .set({ status: "sent", sentAt: now, attempts: sql`${notifications.attempts} + 1`, externalId, error: null, batchId: rows.length > 1 ? rows[0].id : null })
    .where(inArray(notifications.id, ids));
  for (const r of rows) await syncDeliveries([r.id], "sent", r.attempts + 1);
}

async function markFailed(rows: Row[], err: unknown, now: Date, opts: { final?: boolean } = {}) {
  const msg = err instanceof Error ? err.message : String(err);
  for (const r of rows) {
    const attempts = r.attempts + 1;
    const final = opts.final || attempts >= MAX_ATTEMPTS;
    await db
      .update(notifications)
      .set({
        attempts,
        error: msg.slice(0, 500),
        status: final ? "failed" : "pending",
        nextAttemptAt: final ? r.nextAttemptAt : new Date(now.getTime() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60000),
      })
      .where(eq(notifications.id, r.id));
    const channel = r.channel as Channel;
    if (!final) {
      await syncDeliveries([r.id], "retrying", attempts, `${CHANNEL_LABEL[channel]} failed (${msg.slice(0, 80)}) · retry ${attempts}/${MAX_ATTEMPTS - 1}`);
      continue;
    }
    // Fall back to mail for chat channels, and show the error in Settings.
    if (channel !== "mail") {
      const fbId = await enqueue({
        key: `${r.key}:fallback`,
        type: r.type,
        channel: "mail",
        title: r.title,
        body: r.body,
        shortText: r.shortText,
        link: r.link,
        taskId: r.taskId,
        projectId: r.projectId,
        reminderId: r.reminderId,
        actions: r.actions,
        scheduledFor: now,
      });
      await syncDeliveries([r.id], "fallback", attempts, `${CHANNEL_LABEL[channel]} failed (${msg.slice(0, 80)}) · fell back to Mail`);
      if (fbId && r.reminderId) {
        await db.insert(reminderDeliveries).values({
          reminderId: r.reminderId,
          notificationId: fbId,
          kind: "fallback",
          channel: "mail",
          status: "queued",
          text: `Mail fallback for ${CHANNEL_LABEL[channel]}`,
        });
      }
    } else {
      await syncDeliveries([r.id], "failed", attempts, `Mail failed: ${msg.slice(0, 120)}`);
    }
    if (!(err instanceof NotReady) || channel !== "mail") await recordChannelError(channel, msg);
  }
}

/** Atomically moves rows from pending to sending; only rows this call claimed are sent. */
async function claim(ids: number[], now: Date): Promise<Row[]> {
  if (!ids.length) return [];
  return db
    .update(notifications)
    .set({ status: "sending", nextAttemptAt: now })
    .where(and(inArray(notifications.id, ids), eq(notifications.status, "pending")))
    .returning();
}

async function release(rows: Row[]) {
  if (!rows.length) return;
  await db
    .update(notifications)
    .set({ status: "pending" })
    .where(and(inArray(notifications.id, rows.map((r) => r.id)), eq(notifications.status, "sending")));
}

/** Link for a short multi-item message: news → /news, task reminders → /projects, otherwise /reminders. */
function fallbackFor(rows: { type: string; taskId?: number | null; projectId?: number | null }[]): string {
  if (rows.every((r) => r.type === "urgent_news")) return "/news";
  if (rows.every((r) => r.type !== "reminder" && (r.taskId != null || r.projectId != null))) return "/projects";
  return "/reminders";
}

/** Types that may join a message a few minutes early (reminders keep their exact time). */
const BATCH_AHEAD_TYPES = ["digest", "urgent_news"] as const;

/**
 * Processes due queue rows. Rows are claimed first (pending → sending) so a row is never
 * sent twice, even when the worker and a "send now" path run at the same time. Queued
 * reminder alerts that became obsolete (done, snoozed, paused, deleted) are skipped.
 * Rows of one channel that are due together go out as one message.
 */
export async function processQueue(now = new Date(), onlyIds?: number[]): Promise<{ sent: number; failed: number }> {
  // Crash recovery: never resend, fail instead (the delivery log shows it).
  const stuck = await db
    .update(notifications)
    .set({ status: "failed", error: "Interrupted while sending (not resent)" })
    .where(and(eq(notifications.status, "sending"), lt(notifications.nextAttemptAt, new Date(now.getTime() - SENDING_TIMEOUT_MS))))
    .returning({ id: notifications.id });
  await syncDeliveries(
    stuck.map((r) => r.id),
    "failed",
    1,
    "Interrupted while sending · not resent",
  );

  const conds = [eq(notifications.status, "pending"), lte(notifications.nextAttemptAt, now), lte(notifications.scheduledFor, now)];
  if (onlyIds) conds.push(inArray(notifications.id, onlyIds.length ? onlyIds : [-1]));
  const candidates = await db.select().from(notifications).where(and(...conds)).orderBy(notifications.id).limit(100);
  if (!candidates.length) return { sent: 0, failed: 0 };

  // Skip alerts whose reminder changed after they were queued (e.g. held for quiet hours).
  const remIds = [...new Set(candidates.map((r) => r.reminderId).filter((x): x is number => !!x))];
  const remRows = remIds.length
    ? await db
        .select({ id: reminders.id, status: reminders.status, paused: reminders.paused, dueAt: reminders.dueAt })
        .from(reminders)
        .where(inArray(reminders.id, remIds))
    : [];
  const remById = new Map(remRows.map((r) => [r.id, r]));
  const live: number[] = [];
  for (const r of candidates) {
    const why = obsoleteReason(r, r.reminderId ? remById.get(r.reminderId) : null, now);
    if (!why) {
      live.push(r.id);
      continue;
    }
    const [u] = await db
      .update(notifications)
      .set({ status: "skipped", error: why })
      .where(and(eq(notifications.id, r.id), eq(notifications.status, "pending")))
      .returning({ id: notifications.id });
    if (u) await syncDeliveries([r.id], "skipped", r.attempts, `${CHANNEL_LABEL[r.channel as Channel] ?? r.channel} · ${why}`);
  }

  const rows = await claim(live, now);
  if (!rows.length) return { sent: 0, failed: 0 };
  const status = await getChannelStatus();
  let sent = 0;
  let failed = 0;

  for (const channel of ["telegram", "mail", "whatsapp"] as Channel[]) {
    const mine = rows.filter((r) => r.channel === channel);
    if (!mine.length) continue;
    if (!status[channel].ready) {
      await markFailed(mine, new NotReady(channelNotReadyMessage(channel, status[channel])), now, { final: true });
      failed += mine.length;
      continue;
    }
    // VITA-117: digest / urgent news rows due within the next 5 minutes join this message instead
    // of arriving one by one. Reminders keep their exact time. Look-ahead rows are claimed too.
    if (!onlyIds && mine.some((r) => r.type !== "test" && r.type !== "message")) {
      const ahead = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.status, "pending"),
            eq(notifications.channel, channel),
            inArray(notifications.type, [...BATCH_AHEAD_TYPES]),
            gt(notifications.scheduledFor, now),
            lte(notifications.scheduledFor, new Date(now.getTime() + 5 * 60000)),
            lte(notifications.nextAttemptAt, now),
          ),
        )
        .orderBy(notifications.scheduledFor)
        .limit(10);
      mine.push(...(await claim(ahead.map((r) => r.id).filter((id) => !mine.some((m) => m.id === id)), now)));
    }
    const batches = planBatches(mine);

    let budget = Infinity;
    if (channel === "whatsapp") {
      const since = new Date(now.getTime() - 60000);
      const [{ n }] = await db
        .select({ n: sql<number>`count(distinct coalesce(${notifications.batchId}, ${notifications.id}))::int` })
        .from(notifications)
        .where(and(eq(notifications.channel, "whatsapp"), eq(notifications.status, "sent"), gte(notifications.sentAt, since)));
      budget = WHATSAPP_PER_MINUTE - n;
    }
    for (const batch of batches) {
      if (budget <= 0) {
        await release(batch); // stays pending, next minute
        continue;
      }
      budget--;
      try {
        const ext = await deliver(channel, batch);
        await markSent(batch, ext, now);
        await clearChannelError(channel);
        sent += batch.length;
      } catch (e) {
        await markFailed(batch, e, now, { final: e instanceof NotReady });
        failed += batch.length;
      }
    }
  }
  return { sent, failed };
}

/** Sends a single message right away (test button, notify_me). Throws with the channel error. */
export async function sendNow(channel: Channel, item: { type?: string; title: string; body?: string; link?: string; actions?: NotifyAction[]; reminderId?: number }) {
  const id = await enqueue({
    key: `${item.type ?? "test"}:${channel}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    type: item.type ?? "test",
    channel,
    title: item.title,
    body: item.body ?? null,
    shortText: item.body ?? item.title,
    link: item.link ?? null,
    actions: item.actions ?? null,
    reminderId: item.reminderId ?? null,
    status: "sending",
  });
  if (item.reminderId && id)
    await db.insert(reminderDeliveries).values({
      reminderId: item.reminderId,
      notificationId: id,
      kind: "test",
      channel,
      status: "queued",
      text: `${CHANNEL_LABEL[channel]} · test message`,
    });
  const status = await getChannelStatus();
  if (!status[channel].ready) {
    await syncDeliveries([id!], "failed", 0, `${CHANNEL_LABEL[channel]} test refused: ${channelNotReadyMessage(channel, status[channel])}`);
    await db.update(notifications).set({ status: "failed", error: channelNotReadyMessage(channel, status[channel]) }).where(eq(notifications.id, id!));
    throw new Error(channelNotReadyMessage(channel, status[channel]));
  }
  const [row] = await db.select().from(notifications).where(eq(notifications.id, id!));
  try {
    const ext = await deliver(channel, [row]);
    await markSent([row], ext, new Date());
    await clearChannelError(channel);
    return { id: row.id };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.update(notifications).set({ status: "failed", attempts: 1, error: msg.slice(0, 500) }).where(eq(notifications.id, row.id));
    await syncDeliveries([row.id], "failed", 1, `${CHANNEL_LABEL[channel]} test failed: ${msg.slice(0, 100)}`);
    await recordChannelError(channel, msg);
    throw new Error(msg);
  }
}
