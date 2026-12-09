import { z } from "zod";
import { getSetting, setSetting } from "@/lib/settings";

/** All mail settings (VITA-130). Credentials are NOT here (they live encrypted on accounts). */
export const mailSettingsSchema = z.object({
  personalFilter: z.object({
    enabled: z.boolean(),
    toMe: z.boolean(),
    notOnlyCc: z.boolean(),
    noLists: z.boolean(),
    noNoreply: z.boolean(),
    vipAlways: z.boolean(),
  }),
  promptBoxesEnabled: z.boolean(),
  defaultSort: z.enum(["newest", "oldest_unanswered", "importance"]),
  defaultView: z.enum(["chat", "list"]),
  chat: z.object({
    mergeThreads: z.boolean(),
    hideQuotes: z.boolean(),
    summary: z.boolean(),
    suggestReplies: z.boolean(),
    markReadOnOpen: z.boolean(),
  }),
  sending: z.object({
    replyFromReceiving: z.boolean(),
    undoSend: z.boolean(),
    sendLater: z.boolean(),
    confirmManyRecipients: z.boolean(),
    warnExternalFromWork: z.boolean(),
  }),
  sync: z.object({
    firstSyncDays: z.number().int().min(1).max(3650),
    maxAttachmentMb: z.number().min(0).max(200),
  }),
});

export type MailSettings = z.infer<typeof mailSettingsSchema>;

export const DEFAULT_MAIL_SETTINGS: MailSettings = {
  personalFilter: { enabled: true, toMe: true, notOnlyCc: true, noLists: true, noNoreply: true, vipAlways: true },
  promptBoxesEnabled: false,
  defaultSort: "newest",
  defaultView: "list",
  chat: { mergeThreads: true, hideQuotes: true, summary: true, suggestReplies: true, markReadOnOpen: true },
  sending: { replyFromReceiving: true, undoSend: true, sendLater: true, confirmManyRecipients: true, warnExternalFromWork: false },
  // 12 months: enough history for search and conversations; older on demand by raising it
  // (Gmail then imports the missing range in the background, docs/mail/sync.md).
  sync: { firstSyncDays: 365, maxAttachmentMb: 25 },
};

const KEY = "mail.settings";

function merge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in out)) continue;
    const cur = out[k];
    out[k] = cur && typeof cur === "object" && !Array.isArray(cur) ? merge(cur, v) : v;
  }
  return out as T;
}

export async function getMailSettings(): Promise<MailSettings> {
  const stored = await getSetting<unknown>(KEY, null);
  const merged = merge(DEFAULT_MAIL_SETTINGS, stored);
  const parsed = mailSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_MAIL_SETTINGS;
}

/** Deep-partial update; validated. Returns the new settings. */
export async function updateMailSettings(patch: unknown): Promise<MailSettings> {
  const next = mailSettingsSchema.parse(merge(await getMailSettings(), patch));
  await setSetting(KEY, next);
  return next;
}
