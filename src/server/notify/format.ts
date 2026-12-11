// Message rendering per channel. WhatsApp: plain text with *bold*. Telegram: HTML + inline
// buttons. Mail: HTML in the dashboard style with signed "Mark done" and "Open" links.
import type { NotifyAction } from "@/db/schema/reminders";
import type { TelegramButton } from "./senders";

export type OutItem = {
  type: string;
  title: string;
  body?: string | null;
  shortText?: string | null;
  /** Absolute URL. */
  link?: string | null;
  actions?: NotifyAction[] | null;
};

export const TYPE_HEADING: Record<string, string> = {
  reminder: "Reminder",
  digest: "Morning digest",
  urgent_news: "Urgent news",
  test: "Test",
  message: "Message",
};

const heading = (t: string) => TYPE_HEADING[t] ?? "Notification";

function headingFor(items: OutItem[]): string {
  const types = new Set(items.map((i) => i.type));
  if (items.length === 1) return heading(items[0].type);
  if (types.size === 1) {
    const t = items[0].type;
    if (t === "reminder") return `${items.length} reminders`;
    return `${heading(t)} · ${items.length}`;
  }
  return `${items.length} notifications`;
}

const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text for WhatsApp (style "whatsapp") or HTML for Telegram (style "telegram"). */
export function renderChat(items: OutItem[], opts: { short: boolean; style: "whatsapp" | "telegram"; fallbackLink?: string }): string {
  const tg = opts.style === "telegram";
  const b = (s: string) => (tg ? `<b>${escHtml(s)}</b>` : `*${s.replace(/\*/g, "")}*`);
  const t = (s: string) => (tg ? escHtml(s) : s);
  const lines: string[] = [];
  if (opts.short) {
    if (items.length === 1) {
      const i = items[0];
      lines.push(b(heading(i.type)));
      lines.push(t(i.shortText ?? "Open the dashboard for details."));
      if (i.link) lines.push(i.link);
    } else {
      lines.push(b(headingFor(items)));
      for (const i of items) lines.push(t(`• ${i.shortText ?? heading(i.type)}`));
      lines.push(opts.fallbackLink ?? items.find((i) => i.link)?.link ?? "");
    }
    return lines.filter(Boolean).join("\n");
  }
  if (items.length === 1) {
    const i = items[0];
    lines.push(`${b(heading(i.type))} · ${t(i.title)}`);
    if (i.body) lines.push(t(i.body));
    if (i.link) lines.push(i.link);
  } else {
    lines.push(b(headingFor(items)));
    items.forEach((i, n) => {
      lines.push("");
      lines.push(`${n + 1}. ${tg ? `<b>${escHtml(i.title)}</b>` : `*${i.title.replace(/\*/g, "")}*`}`);
      if (i.body) lines.push(t(i.body));
      if (i.link) lines.push(i.link);
    });
  }
  // The reply hint only makes sense when there is a reminder or task to act on.
  if (tg && lines.length && items.some((i) => i.actions?.length)) {
    lines.push("");
    lines.push(escHtml("Reply done, snooze 1h or tomorrow."));
  }
  return lines.join("\n").slice(0, 3900);
}

/** Compact occurrence id for Telegram callback data (64-byte limit): epoch minutes, base 36. */
export function occToken(occ: string | Date | null | undefined): string | null {
  if (!occ) return null;
  const t = new Date(occ).getTime();
  return Number.isFinite(t) ? Math.floor(t / 60000).toString(36) : null;
}

/** Inline keyboard: Done · Snooze 1 h · Tomorrow 09:00 for reminders; Done · Open for tasks. */
export function telegramButtons(items: OutItem[], opts: { short: boolean; httpsLinks: boolean }): TelegramButton[][] {
  const rows: TelegramButton[][] = [];
  const multi = items.filter((i) => i.actions?.length).length > 1;
  items.forEach((i, n) => {
    for (const a of i.actions ?? []) {
      const label = multi ? (opts.short ? ` #${n + 1}` : ` · ${i.title.slice(0, 16)}`) : "";
      if (a.kind === "reminder") {
        // The occurrence is part of the data so an old message can't complete a newer one.
        const o = occToken(a.occ);
        const suffix = o ? `:${o}` : "";
        rows.push([
          { text: `Done${label}`, callback_data: `r:done:${a.id}${suffix}` },
          { text: "Snooze 1 h", callback_data: `r:snooze:${a.id}${suffix}` },
          { text: "Tomorrow 09:00", callback_data: `r:tmrw:${a.id}${suffix}` },
        ]);
      } else {
        const row: TelegramButton[] = [{ text: `Done${label}`, callback_data: `t:done:${a.id}` }];
        if (opts.httpsLinks && i.link) row.push({ text: "Open", url: i.link });
        rows.push(row);
      }
    }
  });
  return rows.slice(0, 20);
}

/** Mail in the dashboard style. `doneLinks[i]` is the signed Mark-done URL for item i (if any). */
export function renderMail(items: OutItem[], doneLinks: (string | null)[], opts: { appUrl: string }) {
  // The digest title already reads as a subject ("Today: 2 events, 3 tasks").
  const subject = items.length === 1 ? (items[0].type === "digest" ? items[0].title : `${heading(items[0].type)}: ${items[0].title}`) : headingFor(items);
  const btn = (href: string, label: string, primary = false) =>
    `<a href="${escHtml(href)}" style="display:inline-block;padding:8px 14px;border-radius:999px;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;text-decoration:none;${
      primary ? "background:#EDEBE6;color:#0F0F0E" : "border:1px solid #34342F;color:#EDEBE6"
    }">${label}</a>`;
  const blocks = items
    .map((i, n) => {
      const actions = [doneLinks[n] ? btn(doneLinks[n]!, "Mark done", true) : "", i.link ? btn(i.link, i.actions?.[0]?.kind === "task" ? "Open task" : "Open") : ""]
        .filter(Boolean)
        .join("&nbsp;&nbsp;");
      return `<tr><td style="padding:18px 22px;border-top:1px solid #232321">
<div style="font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#9B9890">${escHtml(heading(i.type))}</div>
<div style="font-size:16px;color:#EDEBE6;margin-top:6px">${escHtml(i.title)}</div>
${i.body ? `<div style="font-size:14px;color:#9B9890;margin-top:6px;white-space:pre-line">${escHtml(i.body)}</div>` : ""}
${actions ? `<div style="margin-top:14px">${actions}</div>` : ""}
</td></tr>`;
    })
    .join("");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#0F0F0E;font-family:Inter,system-ui,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#161615;border:1px solid #232321;border-radius:24px;border-collapse:separate">
<tr><td style="padding:20px 22px"><span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:9px;background:#EDEBE6;color:#0F0F0E;font-family:ui-monospace,monospace;font-size:10px">LT</span>
<span style="color:#EDEBE6;font-size:14px;margin-left:10px">Command Center</span></td></tr>
${blocks}
<tr><td style="padding:16px 22px;border-top:1px solid #232321;color:#6E6D68;font-size:12px">Sent by your Command Center · <a href="${escHtml(
    opts.appUrl,
  )}/?settings=notifications" style="color:#9B9890">Notification settings</a> · Mark-done links expire after 24 h.</td></tr>
</table></body></html>`;
  const text = items
    .map((i, n) => [`${heading(i.type)}: ${i.title}`, i.body ?? "", doneLinks[n] ? `Mark done: ${doneLinks[n]}` : "", i.link ? `Open: ${i.link}` : ""].filter(Boolean).join("\n"))
    .join("\n\n");
  return { subject, html, text };
}
