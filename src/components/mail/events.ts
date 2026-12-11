"use client";
// Window events between the header (compose button) and the mail views, and the toast.
import type { MailAddress } from "@/db/schema/mail";

export type ComposePrefill = {
  accountId?: number;
  to?: MailAddress[];
  cc?: MailAddress[];
  bcc?: MailAddress[];
  subject?: string;
  text?: string;
  /** Rich text (restored after undo send); wins over `text` when set. */
  html?: string | null;
  replyToMessageId?: number | null;
  draftId?: number | null;
  attachments?: { filename: string; contentType: string; size: number; key: string }[];
  /** Send later time (ISO). */
  sendAt?: string | null;
};

export function openCompose(prefill: ComposePrefill = {}) {
  window.dispatchEvent(new CustomEvent<ComposePrefill>("mail:compose", { detail: prefill }));
}

export type Toast = { text: string; action?: { label: string; run: () => void }; ms?: number; error?: boolean };

export function toast(t: Toast) {
  window.dispatchEvent(new CustomEvent<Toast>("mail:toast", { detail: t }));
}
