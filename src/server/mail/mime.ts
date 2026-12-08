// Builds RFC 822 messages for sending and drafts.
import { randomBytes } from "node:crypto";
import MailComposer from "nodemailer/lib/mail-composer";
import type { MailAddress } from "@/db/schema/mail";
import { domainOf } from "./addresses";

export type ComposeInput = {
  from: MailAddress;
  to: MailAddress[];
  cc?: MailAddress[];
  bcc?: MailAddress[];
  subject: string;
  text: string;
  html?: string | null;
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
  date?: Date;
  attachments?: { filename: string; contentType: string; content: Buffer }[];
  /** Extra headers (seed / tests: List-Unsubscribe, List-Id). */
  headers?: Record<string, string>;
};

export function newMessageId(fromAddress: string): string {
  return `<${Date.now().toString(36)}.${randomBytes(8).toString("hex")}@${domainOf(fromAddress) || "houston.local"}>`;
}

const fmt = (a: MailAddress) => (a.name ? { name: a.name, address: a.address } : a.address);

export async function buildMime(input: ComposeInput, opts: { keepBcc?: boolean } = {}): Promise<Buffer> {
  const mail = new MailComposer({
    from: fmt(input.from),
    to: input.to.map(fmt),
    cc: input.cc?.length ? input.cc.map(fmt) : undefined,
    bcc: input.bcc?.length ? input.bcc.map(fmt) : undefined,
    subject: input.subject,
    text: input.text,
    html: input.html ?? undefined,
    messageId: input.messageId,
    inReplyTo: input.inReplyTo ?? undefined,
    references: input.references?.length ? input.references.join(" ") : undefined,
    date: input.date ?? new Date(),
    headers: input.headers,
    attachments: input.attachments?.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
  }).compile();
  if (opts.keepBcc) mail.keepBcc = true;
  return mail.build();
}

export function replySubject(subject: string): string {
  return /^\s*(re|aw)\s*:/i.test(subject) ? subject : `Re: ${subject}`;
}

export function forwardSubject(subject: string): string {
  return /^\s*(fwd?|wg)\s*:/i.test(subject) ? subject : `Fwd: ${subject}`;
}

/** Plain text → minimal HTML (compose sends both parts). */
export function textToHtml(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div>${esc.replace(/\n/g, "<br>")}</div>`;
}

export function appendSignature(text: string, html: string | null | undefined, signature: string | null | undefined) {
  if (!signature?.trim() || text.includes(signature.trim())) return { text, html: html ?? null };
  const t = `${text.trimEnd()}\n\n-- \n${signature.trim()}`;
  const h = html ? `${html}<br><div>-- <br>${textToHtml(signature.trim()).slice(5, -6)}</div>` : null;
  return { text: t, html: h };
}
