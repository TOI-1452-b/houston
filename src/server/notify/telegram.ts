// Telegram as a full channel (VITA-137): own bot token, one-time link code, webhook with
// secret_token (or long polling in the worker), reply buttons and text replies.
import { randomBytes } from "node:crypto";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { safeEqual } from "@/lib/crypto";
import {
  completeReminder,
  getReminderRow,
  latestTelegramReminder,
  markReacted,
  reminderForTelegramMessage,
  snoozeReminder,
} from "@/server/reminders/service";
import { fmtTime, fmtWhen } from "@/server/reminders/lib/time";
import { parseReply } from "./reply";
import { occToken } from "./format";
import { appUrl, getTelegramToken } from "./config";
import { getTimeZone } from "./prefs";
import { telegramCall } from "./senders";
import { completeTask } from "./tasks";

type FetchFn = typeof fetch;

/* ---------- Setup ---------- */

/** Validates the token with getMe, stores it encrypted and registers webhook or polling. */
export async function saveBotToken(token: string, fetchImpl: FetchFn = fetch) {
  const t = token.trim();
  if (!/^\d+:[\w-]{20,}$/.test(t)) throw new Error("That doesn't look like a bot token (123456:ABC…).");
  const me = await telegramCall<{ username: string }>(t, "getMe", {}, fetchImpl);
  await setSetting("telegram.botToken", t);
  await setSetting("telegram.botUsername", me.username);
  // A new bot means a new chat link.
  await setSetting("telegram.chatId", null);
  await setSetting("telegram.chatLabel", null);
  const mode = await configureUpdates(t, fetchImpl);
  return { username: me.username, mode };
}

/** Webhook when the app is reachable over https, otherwise long polling in the worker. */
export async function configureUpdates(token: string, fetchImpl: FetchFn = fetch): Promise<"webhook" | "polling"> {
  const base = appUrl();
  if (base.startsWith("https://")) {
    const pathSecret = randomBytes(18).toString("base64url");
    const headerSecret = randomBytes(24).toString("hex");
    try {
      await telegramCall(
        token,
        "setWebhook",
        { url: `${base}/api/telegram/webhook/${pathSecret}`, secret_token: headerSecret, allowed_updates: ["message", "callback_query"] },
        fetchImpl,
      );
      await setSetting("telegram.webhookPath", pathSecret);
      await setSetting("telegram.webhookSecret", headerSecret);
      await setSetting("telegram.mode", "webhook");
      return "webhook";
    } catch (e) {
      console.warn("[telegram] setWebhook failed, falling back to polling:", e instanceof Error ? e.message : e);
    }
  }
  await telegramCall(token, "deleteWebhook", { drop_pending_updates: false }, fetchImpl).catch(() => {});
  await setSetting("telegram.mode", "polling");
  return "polling";
}

export async function startLinking(): Promise<{ code: string; command: string; deepLink: string | null; expiresAt: string }> {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(randomBytes(4), (b) => alphabet[b % alphabet.length]).join("");
  const expiresAt = new Date(Date.now() + 15 * 60000).toISOString();
  await setSetting("telegram.linkCode", { code, expiresAt });
  const bot = await getSetting<string | null>("telegram.botUsername", null);
  return { code, command: `/start ${code}`, deepLink: bot ? `https://t.me/${bot}?start=${code}` : null, expiresAt };
}

export async function unlinkChat() {
  await setSetting("telegram.chatId", null);
  await setSetting("telegram.chatLabel", null);
}

export async function verifyWebhook(pathSecret: string, headerSecret: string | null): Promise<boolean> {
  const [p, h] = await Promise.all([
    getSetting<string | null>("telegram.webhookPath", null),
    getSetting<string | null>("telegram.webhookSecret", null),
  ]);
  return !!p && !!h && !!headerSecret && safeEqual(p, pathSecret) && safeEqual(h, headerSecret);
}

/* ---------- Updates ---------- */

type TgChat = { id: number; username?: string; first_name?: string; title?: string };
type TgMessage = { message_id: number; chat: TgChat; text?: string; reply_to_message?: { message_id: number } };
export type TgUpdate = {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; data?: string; message?: TgMessage; from?: { id: number } };
};

async function logIgnored(update: TgUpdate, chat: TgChat | undefined) {
  console.warn(`[telegram] ignored update ${update.update_id} from chat ${chat?.id ?? "?"}`);
  await db
    .insert(notifications)
    .values({
      key: `tg-in:${update.update_id}`,
      type: "inbound_ignored",
      channel: "telegram",
      title: `Ignored message from chat ${chat?.id ?? "?"}${chat?.username ? ` (@${chat.username})` : ""}`,
      status: "skipped",
      sentAt: new Date(),
    })
    .onConflictDoNothing();
}

/** Handles one Telegram update (webhook or polling). Returns a short description for logs. */
export async function handleUpdate(update: TgUpdate, fetchImpl: FetchFn = fetch): Promise<string> {
  const token = await getTelegramToken();
  if (!token) return "no token";
  const call = (method: string, payload: Record<string, unknown>) => telegramCall(token, method, payload, fetchImpl).catch((e) => console.warn("[telegram]", e.message));
  const linked = await getSetting<string | null>("telegram.chatId", null);
  const tz = await getTimeZone();
  const now = new Date();

  const msg = update.message;
  const cb = update.callback_query;
  const chat = msg?.chat ?? cb?.message?.chat;

  // Linking: "/start CODE" from any chat while a code is pending.
  if (msg?.text?.startsWith("/start")) {
    const code = msg.text.split(/\s+/)[1]?.trim().toUpperCase();
    const pending = await getSetting<{ code: string; expiresAt: string } | null>("telegram.linkCode", null);
    if (code && pending && pending.code === code && new Date(pending.expiresAt) > now) {
      const label = msg.chat.username ? `@${msg.chat.username}` : (msg.chat.first_name ?? msg.chat.title ?? String(msg.chat.id));
      await setSetting("telegram.chatId", String(msg.chat.id));
      await setSetting("telegram.chatLabel", label);
      await setSetting("telegram.linkCode", null);
      await call("sendMessage", { chat_id: msg.chat.id, text: "Linked to your Command Center. Reminders will arrive here; reply done, snooze 1h or tomorrow." });
      return "linked";
    }
    if (!linked || String(msg.chat.id) !== String(linked)) {
      await logIgnored(update, chat);
      return "ignored (bad code)";
    }
  }

  if (!linked || !chat || String(chat.id) !== String(linked)) {
    await logIgnored(update, chat);
    if (cb) await call("answerCallbackQuery", { callback_query_id: cb.id });
    return "ignored";
  }

  if (cb?.data) {
    const [kind, action, idStr, occ] = cb.data.split(":");
    const id = Number(idStr);
    let result = "";
    try {
      if (kind === "r") {
        const r = await getReminderRow(id);
        if (!r) result = "Reminder was deleted";
        else if (occ && (r.status === "done" || occToken(r.occurrenceAt) !== occ)) result = "Already handled";
        else if (action === "done") {
          await completeReminder(id, "user", "telegram");
          result = `✓ Done ${fmtTime(now, tz)}`;
        } else if (action === "snooze" || action === "tmrw") {
          const u = await snoozeReminder(id, action === "snooze" ? { minutes: 60 } : { preset: "tomorrow" }, "user", "telegram");
          result = `Snoozed until ${fmtWhen(u.dueAt!, u.timeZone)}`;
        }
      } else if (kind === "t" && action === "done") {
        const s = await completeTask(id);
        result = s === "missing" ? "Task was deleted" : `✓ Done ${fmtTime(now, tz)}`;
      }
    } catch (e) {
      result = e instanceof Error ? e.message : "Failed";
    }
    await call("answerCallbackQuery", { callback_query_id: cb.id, text: result.slice(0, 190) });
    if (cb.message && result) {
      const original = (cb.message as TgMessage & { text?: string }).text ?? "";
      await call("editMessageText", {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        text: `${original.split("\n\nReply done")[0]}\n\n${result}`.slice(0, 4000),
        link_preview_options: { is_disabled: true },
      });
    }
    return `callback ${cb.data}: ${result}`;
  }

  if (msg?.text) {
    const cmd = parseReply(msg.text, tz, now);
    const replyTo = msg.reply_to_message ? await reminderForTelegramMessage(`${chat.id}:${msg.reply_to_message.message_id}`) : [];
    const target = replyTo[0] ?? (await latestTelegramReminder());
    // Any answer to a reminder message counts as a reaction and stops nagging.
    if (replyTo[0]) await markReacted(replyTo[0]);
    if (!cmd) {
      await call("sendMessage", { chat_id: chat.id, text: "Reply done, snooze 30m, snooze 2h, tomorrow or tomorrow 10:00 to a reminder." });
      return "unknown text";
    }
    if (!target) {
      await call("sendMessage", { chat_id: chat.id, text: "No reminder to act on yet." });
      return "no target";
    }
    const r = await getReminderRow(target);
    if (!r) return "missing";
    await markReacted(target);
    let text: string;
    if (cmd.action === "done") {
      await completeReminder(target, "user", "telegram");
      text = `✓ Done ${fmtTime(now, tz)} · ${r.title}`;
    } else {
      const u = await snoozeReminder(target, cmd.spec, "user", "telegram");
      text = `Snoozed until ${fmtWhen(u.dueAt!, u.timeZone)} · ${r.title}`;
    }
    await call("sendMessage", { chat_id: chat.id, text, reply_to_message_id: msg.message_id });
    return text;
  }
  return "nothing to do";
}

/* ---------- Long polling (worker) ---------- */

export async function pollUpdates(timeoutSec = 25, fetchImpl: FetchFn = fetch): Promise<number> {
  const token = await getTelegramToken();
  if (!token) return 0;
  const mode = await getSetting<string | null>("telegram.mode", null);
  if (mode === "webhook") return 0;
  const offset = await getSetting<number>("telegram.updateOffset", 0);
  const updates = await telegramCall<TgUpdate[]>(
    token,
    "getUpdates",
    { offset: offset || undefined, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] },
    fetchImpl,
    (timeoutSec + 10) * 1000,
  );
  for (const u of updates) {
    try {
      await handleUpdate(u, fetchImpl);
    } catch (e) {
      console.error("[telegram] update failed", e);
    }
    await setSetting("telegram.updateOffset", u.update_id + 1);
  }
  return updates.length;
}
