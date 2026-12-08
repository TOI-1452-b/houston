// RFC 822 → normalized message. Every connector delivers raw MIME, so parsing,
// sanitizing and quote detection happen here once.
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import type { MailAddress } from "@/db/schema/mail";
import { isNoreplyAddress, normalizeAddress } from "./addresses";
import { detectQuotes, makeSnippet, newText } from "./quotes";
import { htmlToText, sanitizeMailHtml } from "./sanitize";

export type ParsedAttachment = {
  filename: string;
  contentType: string;
  size: number;
  content: Buffer;
  inline: boolean;
};

export type NormalizedMessage = {
  messageIdHeader: string | null;
  inReplyTo: string | null;
  references: string[];
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  replyTo: MailAddress[];
  date: Date;
  subject: string;
  text: string;
  html: string | null;
  hasRemoteImages: boolean;
  snippet: string;
  quotedFrom: number | null;
  signatureFrom: number | null;
  listId: string | null;
  listUnsubscribe: string | null;
  isNoreply: boolean;
  headers: Record<string, string>;
  attachments: ParsedAttachment[];
};

const SKIP_HEADERS = new Set([
  "received",
  "dkim-signature",
  "arc-seal",
  "arc-message-signature",
  "arc-authentication-results",
  "x-google-smtp-source",
  "x-received",
  "authentication-results",
  "received-spf",
  "x-gm-message-state",
  "content-type",
  "content-transfer-encoding",
  "mime-version",
]);

function addrs(v: AddressObject | AddressObject[] | undefined): MailAddress[] {
  if (!v) return [];
  const list = Array.isArray(v) ? v : [v];
  const out: MailAddress[] = [];
  for (const o of list)
    for (const a of o.value) {
      if (a.address) out.push({ address: normalizeAddress(a.address), ...(a.name ? { name: a.name } : {}) });
      for (const g of a.group ?? []) if (g.address) out.push({ address: normalizeAddress(g.address), ...(g.name ? { name: g.name } : {}) });
    }
  return out;
}

function headerString(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(headerString).join(", ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.text === "string") return o.text;
    if (typeof o.value === "string") return o.value;
    return JSON.stringify(v);
  }
  return String(v);
}

function cleanId(v: string | undefined | null): string | null {
  if (!v) return null;
  const s = v.trim();
  return s ? (s.startsWith("<") ? s : `<${s}>`) : null;
}

export function normalizeParsed(p: ParsedMail): NormalizedMessage {
  // Raw header lines: mailparser merges List-* headers into one object, rules need the originals.
  const headers: Record<string, string> = {};
  for (const h of p.headerLines ?? []) {
    const k = h.key.toLowerCase();
    if (SKIP_HEADERS.has(k) || headers[k]) continue;
    const i = h.line.indexOf(":");
    const v = h.line.slice(i + 1).replace(/\r?\n[ \t]+/g, " ").trim();
    if (v) headers[k] = v.slice(0, 500);
  }
  for (const [k, v] of p.headers) {
    if (SKIP_HEADERS.has(k) || headers[k] || k === "list") continue;
    const s = headerString(v);
    if (s) headers[k] = s.slice(0, 500);
  }
  const rawHtml = typeof p.html === "string" ? p.html : null;
  const sanitized = rawHtml ? sanitizeMailHtml(rawHtml) : null;
  const text = (p.text ?? (rawHtml ? htmlToText(rawHtml) : "")).replace(/\r\n/g, "\n");
  const quotes = detectQuotes(text);
  const from = addrs(p.from)[0] ?? { address: "" };
  const listId = headers["list-id"] ?? null;
  const listUnsubscribe = headers["list-unsubscribe"] ?? null;
  const refs = Array.isArray(p.references) ? p.references : p.references ? [p.references] : [];
  return {
    messageIdHeader: cleanId(p.messageId),
    inReplyTo: cleanId(p.inReplyTo),
    references: refs.map((r) => cleanId(r)).filter((r): r is string => !!r),
    from,
    to: addrs(p.to),
    cc: addrs(p.cc),
    bcc: addrs(p.bcc),
    replyTo: addrs(p.replyTo),
    date: p.date ?? new Date(),
    subject: p.subject ?? "",
    text,
    html: sanitized?.html ?? null,
    hasRemoteImages: sanitized?.hasRemoteImages ?? false,
    snippet: makeSnippet(newText(text, quotes)),
    quotedFrom: quotes.quotedFrom,
    signatureFrom: quotes.signatureFrom,
    listId,
    listUnsubscribe,
    isNoreply:
      isNoreplyAddress(from.address) ||
      /auto-(generated|replied)/i.test(headers["auto-submitted"] ?? "") ||
      /bulk|list|junk/i.test(headers["precedence"] ?? ""),
    headers,
    attachments: p.attachments.map((a) => ({
        filename: a.filename ?? "attachment",
        contentType: a.contentType,
        size: a.size,
        content: a.content,
        inline: a.contentDisposition === "inline" && !!a.cid,
      })),
  };
}

export async function parseRaw(raw: Buffer | string): Promise<NormalizedMessage> {
  return normalizeParsed(await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true }));
}
