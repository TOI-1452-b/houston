// Reply / reply-all / forward prefill (client-safe, no server imports).
import type { MailAddress } from "@/db/schema/mail";
import type { ComposePrefill } from "./events";

/** Split typed recipients ("a@x.com, Lena <l@y.de>; b@z.org") into addresses and leftovers. */
export function parseRecipients(text: string): { valid: MailAddress[]; invalid: string[] } {
  // Split on , and ; outside quotes and <…>; a part without "<" may hold several space-separated addresses.
  const parts: string[] = [];
  let cur = "";
  let quoted = false;
  let angle = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "<") angle = true;
    else if (ch === ">") angle = false;
    if ((ch === "," || ch === ";") && !quoted && !angle) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const valid: MailAddress[] = [];
  const invalid: string[] = [];
  const isAddress = (a: string) => /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(a);
  for (const raw of parts.map((p) => p.trim()).filter(Boolean)) {
    const m = /^(.*)<([^>]+)>$/.exec(raw);
    if (m) {
      const address = m[2].trim().toLowerCase();
      const name = m[1].trim().replace(/^"|"$/g, "").trim();
      if (isAddress(address)) valid.push(name ? { address, name } : { address });
      else invalid.push(raw);
      continue;
    }
    for (const w of raw.split(/\s+/)) {
      if (isAddress(w.toLowerCase())) valid.push({ address: w.toLowerCase() });
      else invalid.push(w);
    }
  }
  return { valid, invalid };
}

export type ReplySource = {
  id: number;
  accountId: number;
  fromAddress: string;
  fromName: string | null;
  fromMe: boolean;
  to: MailAddress[];
  cc: MailAddress[];
  replyTo: MailAddress[];
  subject: string;
  text: string;
  date: string | Date;
  attachments?: { filename: string; contentType: string; size: number; key?: string | null; inline?: boolean }[];
};

export function replySubject(subject: string): string {
  return /^\s*(re|aw)\s*:/i.test(subject) ? subject : `Re: ${subject}`;
}

export function forwardSubject(subject: string): string {
  return /^\s*(fwd?|wg)\s*:/i.test(subject) ? subject : `Fwd: ${subject}`;
}

function uniq(list: MailAddress[], mine: Set<string>): MailAddress[] {
  const seen = new Set<string>();
  return list.filter((a) => {
    const k = a.address.toLowerCase();
    if (mine.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Recipients for a reply. My own last message → reply to its recipients. */
export function replyRecipients(m: ReplySource, mine: Set<string>, all: boolean): { to: MailAddress[]; cc: MailAddress[] } {
  if (m.fromMe) return { to: uniq(m.to, mine), cc: all ? uniq(m.cc, mine) : [] };
  const sender = m.replyTo.length ? m.replyTo : [{ address: m.fromAddress, ...(m.fromName ? { name: m.fromName } : {}) }];
  const to = uniq(all ? [...sender, ...m.to] : sender, mine);
  const cc = all ? uniq(m.cc, mine).filter((c) => !to.some((t) => t.address.toLowerCase() === c.address.toLowerCase())) : [];
  return { to, cc };
}

function quote(m: ReplySource): string {
  const d = new Date(m.date).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const body = m.text.split("\n").map((l) => `> ${l}`).join("\n");
  return `\n\nOn ${d}, ${m.fromName || m.fromAddress} wrote:\n${body}`;
}

export function replyPrefill(m: ReplySource, mine: Set<string>, opts: { all: boolean; accountId: number }): ComposePrefill {
  const r = replyRecipients(m, mine, opts.all);
  return { accountId: opts.accountId, to: r.to, cc: r.cc, subject: replySubject(m.subject), text: quote(m), replyToMessageId: m.id };
}

export function forwardPrefill(m: ReplySource, accountId: number): ComposePrefill {
  const d = new Date(m.date).toLocaleString("en-GB");
  // Forward carries the original files (stored ones; a file still syncing can't be attached yet).
  const attachments = (m.attachments ?? [])
    .filter((a) => !a.inline && a.key)
    .map((a) => ({ filename: a.filename, contentType: a.contentType, size: a.size, key: a.key! }));
  return {
    accountId,
    to: [],
    attachments,
    subject: forwardSubject(m.subject),
    text: `\n\n---------- Forwarded message ----------\nFrom: ${m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromAddress}\nDate: ${d}\nSubject: ${m.subject}\n\n${m.text}`,
  };
}
