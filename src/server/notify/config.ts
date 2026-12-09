// Reads channel credentials from settings. Agreed SMTP keys with the Auth session:
// smtp.host, smtp.port, smtp.secure, smtp.user, smtp.password (secret), smtp.from.
// Resend shortcut: smtp.resendKey (secret) → smtp.resend.com:587 (STARTTLS), user "resend".
import { getSetting } from "@/lib/settings";
import { getRecipientEmail } from "./prefs";
import type { CallMeBotConfig, SmtpConfig } from "./senders";

export async function getSmtpConfig(): Promise<SmtpConfig | null> {
  const [host, port, secure, smtpUser, password, from, resendKey, to] = await Promise.all([
    getSetting<string | null>("smtp.host", null),
    getSetting<number | string | null>("smtp.port", null),
    getSetting<boolean | string | null>("smtp.secure", null),
    getSetting<string | null>("smtp.user", null),
    getSetting<string | null>("smtp.password", null).catch(() => null),
    getSetting<string | null>("smtp.from", null),
    getSetting<string | null>("smtp.resendKey", null).catch(() => null),
    getRecipientEmail(),
  ]);
  if (!to) return null;
  if (host) {
    const p = Number(port ?? 587);
    return {
      host,
      port: p,
      secure: secure == null ? p === 465 : secure === true || secure === "true",
      user: smtpUser ?? undefined,
      password: password ?? undefined,
      from: from || smtpUser || to,
      to,
    };
  }
  if (resendKey) return { host: "smtp.resend.com", port: 587, secure: false, user: "resend", password: resendKey, from: from || to, to };
  return null;
}

export async function getCallMeBotConfig(): Promise<CallMeBotConfig | null> {
  const [phone, apiKey] = await Promise.all([
    getSetting<string | null>("whatsapp.phone", null),
    getSetting<string | null>("callmebot.apiKey", null).catch(() => null),
  ]);
  return phone && apiKey ? { phone, apiKey } : null;
}

export async function getTelegramToken(): Promise<string | null> {
  return getSetting<string | null>("telegram.botToken", null).catch(() => null);
}

export async function getTelegramConfig(): Promise<{ token: string; chatId: string } | null> {
  const [token, chatId] = await Promise.all([getTelegramToken(), getSetting<string | null>("telegram.chatId", null)]);
  return token && chatId ? { token, chatId: String(chatId) } : null;
}

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const absUrl = (path: string) => (path.startsWith("http") ? path : `${appUrl()}${path.startsWith("/") ? "" : "/"}${path}`);
