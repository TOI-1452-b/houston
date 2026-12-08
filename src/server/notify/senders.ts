// Channel senders. Pure functions with injectable fetch/transport so they can be unit-tested.
import nodemailer from "nodemailer";

type FetchFn = typeof fetch;

/* ---------- WhatsApp via CallMeBot ---------- */

export type CallMeBotConfig = { phone: string; apiKey: string };

/** Normalise "+49 151 234" / "0049..." to "+49151234". */
export function normalizePhone(p: string): string {
  let s = p.replace(/[\s()\-/]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (!s.startsWith("+")) s = "+" + s;
  return s;
}

export function callMeBotUrl(cfg: CallMeBotConfig, text: string): string {
  return (
    "https://api.callmebot.com/whatsapp.php?phone=" +
    encodeURIComponent(normalizePhone(cfg.phone)) +
    "&text=" +
    encodeURIComponent(text) +
    "&apikey=" +
    encodeURIComponent(cfg.apiKey)
  );
}

export async function sendWhatsApp(cfg: CallMeBotConfig, text: string, fetchImpl: FetchFn = fetch): Promise<void> {
  const res = await fetchImpl(callMeBotUrl(cfg, text), { signal: AbortSignal.timeout(20000) });
  const body = await res.text().catch(() => "");
  if (!res.ok) throw new Error(`CallMeBot HTTP ${res.status}${body ? `: ${strip(body)}` : ""}`);
  // CallMeBot answers 200 with an HTML page; errors are only in the text.
  if (/APIKey is invalid|invalid api ?key|ERROR|not allowed|Paused/i.test(body)) throw new Error(`CallMeBot: ${strip(body)}`);
}

function strip(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/* ---------- Telegram Bot API ---------- */

export type TelegramButton = { text: string; callback_data?: string; url?: string };

export async function telegramCall<T = unknown>(
  token: string,
  method: string,
  payload: Record<string, unknown> = {},
  fetchImpl: FetchFn = fetch,
  timeoutMs = 20000,
): Promise<T> {
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json: { ok?: boolean; result?: T; description?: string; error_code?: number } = {};
  try {
    json = await res.json();
  } catch {}
  if (!res.ok || !json.ok) {
    const desc = json.description ?? `HTTP ${res.status}`;
    // Never leak the token in errors.
    throw new Error(`Telegram ${method}: ${desc}`.replaceAll(token, "•••"));
  }
  return json.result as T;
}

export async function sendTelegram(
  cfg: { token: string; chatId: string },
  html: string,
  buttons: TelegramButton[][] = [],
  fetchImpl: FetchFn = fetch,
): Promise<{ messageId: number }> {
  const r = await telegramCall<{ message_id: number }>(
    cfg.token,
    "sendMessage",
    {
      chat_id: cfg.chatId,
      text: html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
    },
    fetchImpl,
  );
  return { messageId: r.message_id };
}

/* ---------- Mail via SMTP ---------- */

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
  to: string;
};

export type MailContent = { subject: string; text: string; html: string };

type TransportFactory = (opts: Record<string, unknown>) => { sendMail: (m: Record<string, unknown>) => Promise<unknown> };

export async function sendMail(
  cfg: SmtpConfig,
  mail: MailContent,
  createTransport: TransportFactory = nodemailer.createTransport as unknown as TransportFactory,
): Promise<void> {
  const t = createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.user ? { user: cfg.user, pass: cfg.password ?? "" } : undefined,
    connectionTimeout: 15000,
  });
  await t.sendMail({ from: cfg.from, to: cfg.to, subject: mail.subject, text: mail.text, html: mail.html });
}
