import { describe, expect, it, vi } from "vitest";
import { callMeBotUrl, normalizePhone, sendMail, sendTelegram, sendWhatsApp, telegramCall } from "./senders";
import { occToken, renderChat, renderMail, telegramButtons, type OutItem } from "./format";
import { signAction, verifyAction } from "./links";
import { parseReply } from "./reply";
import { zonedToUtc, fmtTime } from "@/server/reminders/lib/time";

const okFetch = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("WhatsApp via CallMeBot", () => {
  it("builds the documented GET url with url-encoded text", () => {
    const url = callMeBotUrl({ phone: "0049 151 234 567", apiKey: "k&1" }, "*Hi* 3 tasks & more");
    expect(url).toBe("https://api.callmebot.com/whatsapp.php?phone=%2B49151234567&text=*Hi*%203%20tasks%20%26%20more&apikey=k%261");
    expect(normalizePhone("+49 (151) 234-567")).toBe("+49151234567");
  });
  it("sends and detects errors in a 200 page", async () => {
    const f = okFetch("<p>Message queued. You will receive it in a few seconds.</p>");
    await sendWhatsApp({ phone: "+49151", apiKey: "k" }, "hi", f);
    expect(f).toHaveBeenCalledOnce();
    await expect(sendWhatsApp({ phone: "+49151", apiKey: "k" }, "hi", okFetch("<b>APIKey is invalid.</b>"))).rejects.toThrow(/APIKey is invalid/);
    await expect(sendWhatsApp({ phone: "+49151", apiKey: "k" }, "hi", okFetch("down", 503))).rejects.toThrow(/HTTP 503/);
  });
});

describe("Telegram", () => {
  it("posts sendMessage with HTML and inline buttons", async () => {
    const f = okFetch({ ok: true, result: { message_id: 42 } });
    const r = await sendTelegram({ token: "1:abc", chatId: "99" }, "<b>x</b>", [[{ text: "Done", callback_data: "r:done:1" }]], f);
    expect(r.messageId).toBe(42);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/bot1:abc/sendMessage");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ chat_id: "99", parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Done", callback_data: "r:done:1" }]] } });
  });
  it("never leaks the token in errors", async () => {
    const f = okFetch({ ok: false, description: "Unauthorized for 1:secret" }, 401);
    await expect(telegramCall("1:secret", "getMe", {}, f)).rejects.toThrow("Telegram getMe: Unauthorized for •••");
  });
});

describe("Mail", () => {
  it("passes SMTP settings and content to the transport", async () => {
    const sendMailFn = vi.fn(async () => ({}));
    const create = vi.fn(() => ({ sendMail: sendMailFn }));
    await sendMail({ host: "smtp.x", port: 465, secure: true, user: "u", password: "p", from: "a@x", to: "b@x" }, { subject: "S", text: "T", html: "<b>H</b>" }, create);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ host: "smtp.x", port: 465, secure: true, auth: { user: "u", pass: "p" } }));
    expect(sendMailFn).toHaveBeenCalledWith({ from: "a@x", to: "b@x", subject: "S", text: "T", html: "<b>H</b>" });
  });
});

describe("formatting", () => {
  const items: OutItem[] = [
    { type: "reminder", title: "Call the notary", body: "Due Today 16:00", shortText: "Reminder due 16:00", link: "https://cc.example/reminders/1", actions: [{ kind: "reminder", id: 1, occ: "2026-12-08T15:00:00.000Z" }] },
    { type: "reminder", title: "Send report", body: "Due Today 16:00", shortText: "Reminder due 16:00", link: "https://cc.example/reminders/2", actions: [{ kind: "reminder", id: 2 }] },
  ];
  it("WhatsApp uses *bold* and batches", () => {
    const one = renderChat([items[0]], { short: false, style: "whatsapp" });
    expect(one).toBe("*Reminder* · Call the notary\nDue Today 16:00\nhttps://cc.example/reminders/1");
    const many = renderChat(items, { short: false, style: "whatsapp" });
    expect(many).toContain("*2 reminders*");
    expect(many).toContain("2. *Send report*");
  });
  it("short content hides titles", () => {
    const s = renderChat(items, { short: true, style: "whatsapp", fallbackLink: "https://cc.example/reminders" });
    expect(s).not.toContain("notary");
    expect(s).toContain("Reminder due 16:00");
    expect(s).toContain("https://cc.example/reminders");
  });
  it("Telegram escapes HTML and adds Done · Snooze 1 h · Tomorrow 09:00 buttons", () => {
    const t = renderChat([{ ...items[0], title: "a<b" }], { short: false, style: "telegram" });
    expect(t).toContain("a&lt;b");
    const b = telegramButtons([items[0]], { short: false, httpsLinks: true });
    const occ = items[0].actions?.[0]?.occ;
    const o = occ ? `:${occToken(occ)}` : "";
    for (const btn of b[0]) expect(new TextEncoder().encode(btn.callback_data!).length).toBeLessThanOrEqual(64);
    expect(b).toEqual([
      [
        { text: "Done", callback_data: `r:done:1${o}` },
        { text: "Snooze 1 h", callback_data: `r:snooze:1${o}` },
        { text: "Tomorrow 09:00", callback_data: `r:tmrw:1${o}` },
      ],
    ]);
    const task = telegramButtons([{ type: "due_soon", title: "T", link: "https://cc.example/projects?task=3", actions: [{ kind: "task", id: 3 }] }], { short: false, httpsLinks: true });
    expect(task[0].map((x) => x.text)).toEqual(["Done", "Open"]);
  });
  it("mail has Mark done and Open links", () => {
    const m = renderMail([items[0]], ["https://cc.example/api/notify/action?t=abc"], { appUrl: "https://cc.example" });
    expect(m.subject).toBe("Reminder: Call the notary");
    expect(m.html).toContain("Mark done");
    expect(m.html).toContain("https://cc.example/api/notify/action?t=abc");
    expect(m.text).toContain("Open: https://cc.example/reminders/1");
  });
});

describe("signed action links", () => {
  process.env.ENCRYPTION_KEY ??= "test-key";
  it("verifies, expires after 24 h and rejects tampering", () => {
    const now = Date.now();
    const t = signAction({ k: "reminder", id: 5, a: "done" }, undefined, now);
    expect(verifyAction(t, now + 1000)).toMatchObject({ k: "reminder", id: 5 });
    expect(verifyAction(t, now + 25 * 3600 * 1000)).toBeNull();
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ k: "task", id: 6, a: "done", exp: now + 1e6 })).toString("base64url");
    expect(verifyAction(`${forged}.${sig}`, now)).toBeNull();
    expect(verifyAction(`${body}.x${sig.slice(1)}`, now)).toBeNull();
  });
});

describe("Telegram text replies", () => {
  const tz = "Europe/Berlin";
  const now = zonedToUtc(2026, 12, 8, 14, 0, tz);
  it("understands done, snooze and tomorrow", () => {
    expect(parseReply("Done", tz, now)).toEqual({ action: "done" });
    expect(parseReply("snooze 30m", tz, now)).toEqual({ action: "snooze", spec: { minutes: 30 } });
    expect(parseReply("snooze 2h", tz, now)).toEqual({ action: "snooze", spec: { minutes: 120 } });
    expect(parseReply("snooze", tz, now)).toEqual({ action: "snooze", spec: { minutes: 60 } });
    expect(parseReply("tomorrow", tz, now)).toEqual({ action: "snooze", spec: { preset: "tomorrow" } });
    const t = parseReply("tomorrow 10:00", tz, now);
    expect(t && t.action === "snooze" && t.spec.until && fmtTime(t.spec.until, tz)).toBe("10:00");
    expect(parseReply("what?", tz, now)).toBeNull();
  });
});
