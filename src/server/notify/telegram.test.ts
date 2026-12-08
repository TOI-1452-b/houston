// Telegram update handling (VITA-137) with mocked settings, service and Bot API fetch.
// A real bot/phone is only needed for the end-to-end check; the code paths are covered here.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { settings, inserted, svc } = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
  inserted: [] as unknown[],
  svc: {
    getReminderRow: vi.fn(),
    completeReminder: vi.fn(),
    snoozeReminder: vi.fn(),
    markReacted: vi.fn(),
    reminderForTelegramMessage: vi.fn(async (id: string) => (id ? [] : []) as number[]),
    latestTelegramReminder: vi.fn(async () => null as number | null),
  },
}));

vi.mock("@/db", () => ({
  db: { insert: () => ({ values: (v: unknown) => ({ onConflictDoNothing: async () => inserted.push(v) }) }) },
}));
vi.mock("@/lib/settings", () => ({
  getSetting: async (k: string, f: unknown) => (settings.has(k) ? settings.get(k) : f),
  setSetting: async (k: string, v: unknown) => void settings.set(k, v),
}));
vi.mock("@/server/reminders/service", () => svc);
vi.mock("./tasks", () => ({ completeTask: vi.fn(async () => "done") }));
vi.mock("./prefs", () => ({ getTimeZone: async () => "Europe/Berlin" }));
vi.mock("./config", () => ({
  appUrl: () => process.env.TEST_APP_URL ?? "http://localhost:3000",
  getTelegramToken: async () => (settings.get("telegram.botToken") as string) ?? null,
}));

import { configureUpdates, handleUpdate, startLinking, verifyWebhook } from "./telegram";
import { occToken } from "./format";

type Call = { method: string; body: Record<string, unknown> };
function bot() {
  const calls: Call[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const method = url.split("/").pop()!;
    calls.push({ method, body: init?.body ? JSON.parse(init.body as string) : {} });
    return new Response(JSON.stringify({ ok: true, result: method === "sendMessage" ? { message_id: 7 } : true }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const OCC = new Date("2026-12-08T08:00:00Z");
const reminder = { id: 5, title: "Call the notary", status: "active", occurrenceAt: OCC, dueAt: OCC, timeZone: "Europe/Berlin" };

beforeEach(() => {
  settings.clear();
  inserted.length = 0;
  Object.values(svc).forEach((f) => f.mockClear());
  settings.set("telegram.botToken", "123:abcdefghijklmnopqrstuvwxyz");
  svc.getReminderRow.mockResolvedValue(reminder);
  svc.snoozeReminder.mockResolvedValue({ ...reminder, dueAt: new Date(OCC.getTime() + 3600000) });
});

describe("linking", () => {
  it("links the first chat that sends the one-time code and ignores others", async () => {
    const { code, command } = await startLinking();
    expect(command).toBe(`/start ${code}`);
    const { f, calls } = bot();
    expect(await handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: 111 }, text: "/start WRONG" } }, f)).toMatch(/ignored/);
    expect(settings.get("telegram.chatId") ?? null).toBeNull();
    expect(await handleUpdate({ update_id: 2, message: { message_id: 2, chat: { id: 42, username: "me" }, text: `/start ${code}` } }, f)).toBe("linked");
    expect(settings.get("telegram.chatId")).toBe("42");
    expect(settings.get("telegram.chatLabel")).toBe("@me");
    expect(calls.at(-1)?.method).toBe("sendMessage");
    // Code is single use: a second chat with the same code is ignored.
    expect(await handleUpdate({ update_id: 3, message: { message_id: 3, chat: { id: 99 }, text: `/start ${code}` } }, f)).toMatch(/ignored/);
    expect(settings.get("telegram.chatId")).toBe("42");
  });
});

describe("other chats", () => {
  it("ignores and logs messages and button presses from any other chat", async () => {
    settings.set("telegram.chatId", "42");
    const { f, calls } = bot();
    expect(await handleUpdate({ update_id: 10, message: { message_id: 1, chat: { id: 666 }, text: "done" } }, f)).toBe("ignored");
    expect(await handleUpdate({ update_id: 11, callback_query: { id: "cb", data: "r:done:5", message: { message_id: 1, chat: { id: 666 } } } }, f)).toBe("ignored");
    expect(svc.completeReminder).not.toHaveBeenCalled();
    expect(inserted).toHaveLength(2);
    expect(inserted[0]).toMatchObject({ type: "inbound_ignored", status: "skipped" });
    expect(calls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
  });
});

describe("buttons", () => {
  beforeEach(() => settings.set("telegram.chatId", "42"));

  it("Done marks the reminder done, answers and edits the message", async () => {
    const { f, calls } = bot();
    const res = await handleUpdate(
      {
        update_id: 20,
        callback_query: { id: "cb1", data: `r:done:5:${occToken(OCC)}`, message: { message_id: 9, chat: { id: 42 }, text: "Reminder · Call the notary\n\nReply done, snooze 1h or tomorrow." } as never },
      },
      f,
    );
    expect(svc.completeReminder).toHaveBeenCalledWith(5, "user", "telegram");
    expect(res).toMatch(/✓ Done \d\d:\d\d/);
    const edit = calls.find((c) => c.method === "editMessageText")!;
    expect(edit.body).toMatchObject({ chat_id: 42, message_id: 9 });
    expect(String(edit.body.text)).toMatch(/^Reminder · Call the notary\n\n✓ Done \d\d:\d\d$/);
  });

  it("Snooze 1 h and Tomorrow snooze the reminder", async () => {
    const { f } = bot();
    await handleUpdate({ update_id: 21, callback_query: { id: "a", data: "r:snooze:5", message: { message_id: 9, chat: { id: 42 } } } }, f);
    expect(svc.snoozeReminder).toHaveBeenLastCalledWith(5, { minutes: 60 }, "user", "telegram");
    await handleUpdate({ update_id: 22, callback_query: { id: "b", data: "r:tmrw:5", message: { message_id: 9, chat: { id: 42 } } } }, f);
    expect(svc.snoozeReminder).toHaveBeenLastCalledWith(5, { preset: "tomorrow" }, "user", "telegram");
  });

  it("a button on an old message never completes a newer occurrence", async () => {
    const { f } = bot();
    const old = occToken(new Date(OCC.getTime() - 7 * 86400000));
    const res = await handleUpdate({ update_id: 23, callback_query: { id: "c", data: `r:done:5:${old}`, message: { message_id: 9, chat: { id: 42 } } } }, f);
    expect(res).toMatch(/Already handled/);
    expect(svc.completeReminder).not.toHaveBeenCalled();
  });
});

describe("text replies", () => {
  beforeEach(() => settings.set("telegram.chatId", "42"));

  it("'snooze 30m' as a reply snoozes that reminder and stops nagging", async () => {
    svc.reminderForTelegramMessage.mockResolvedValueOnce([5]);
    const { f } = bot();
    await handleUpdate({ update_id: 30, message: { message_id: 3, chat: { id: 42 }, text: "snooze 30m", reply_to_message: { message_id: 9 } } }, f);
    expect(svc.reminderForTelegramMessage).toHaveBeenCalledWith("42:9");
    expect(svc.markReacted).toHaveBeenCalledWith(5);
    expect(svc.snoozeReminder).toHaveBeenCalledWith(5, { minutes: 30 }, "user", "telegram");
  });

  it("'done' without a reply acts on the latest reminder sent", async () => {
    svc.latestTelegramReminder.mockResolvedValueOnce(5);
    const { f } = bot();
    await handleUpdate({ update_id: 31, message: { message_id: 4, chat: { id: 42 }, text: "done" } }, f);
    expect(svc.completeReminder).toHaveBeenCalledWith(5, "user", "telegram");
  });

  it("any reply to a reminder message stops nagging, even if not understood", async () => {
    svc.reminderForTelegramMessage.mockResolvedValueOnce([5]);
    const { f, calls } = bot();
    expect(await handleUpdate({ update_id: 32, message: { message_id: 5, chat: { id: 42 }, text: "on my way", reply_to_message: { message_id: 9 } } }, f)).toBe("unknown text");
    expect(svc.markReacted).toHaveBeenCalledWith(5);
    expect(calls[0].method).toBe("sendMessage");
  });
});

describe("webhook", () => {
  it("sets a webhook with secret_token over https and verifies path + header", async () => {
    process.env.TEST_APP_URL = "https://cc.example";
    const { f, calls } = bot();
    expect(await configureUpdates("123:abc", f)).toBe("webhook");
    const set = calls.find((c) => c.method === "setWebhook")!;
    const path = String(set.body.url).split("/").pop()!;
    const header = String(set.body.secret_token);
    expect(set.body.url).toBe(`https://cc.example/api/telegram/webhook/${path}`);
    expect(await verifyWebhook(path, header)).toBe(true);
    expect(await verifyWebhook(path, "nope")).toBe(false);
    expect(await verifyWebhook("other", header)).toBe(false);
    expect(await verifyWebhook(path, null)).toBe(false);
    delete process.env.TEST_APP_URL;
  });

  it("falls back to long polling without https or when setWebhook fails", async () => {
    const { f } = bot();
    expect(await configureUpdates("123:abc", f)).toBe("polling");
    process.env.TEST_APP_URL = "https://cc.example";
    const failing = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.endsWith("setWebhook") ? { ok: false, description: "bad url" } : { ok: true, result: true }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await configureUpdates("123:abc", failing)).toBe("polling");
    expect(settings.get("telegram.mode")).toBe("polling");
    delete process.env.TEST_APP_URL;
  });
});
