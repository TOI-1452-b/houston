"use client";
// Window events between the header (compose button) and the mail views, and the toast.
import type { MailAddress } from "@/db/schema/mail";

export type ComposePrefill = {
  accountId?: number;
  to?: MailAddress[];
  cc?: MailAddress[];
  subject?: string;
  text?: string;
  replyToMessageId?: number | null;
  draftId?: number | null;
};

export function openCompose(prefill: ComposePrefill = {}) {
  window.dispatchEvent(new CustomEvent<ComposePrefill>("mail:compose", { detail: prefill }));
}

export type Toast = { text: string; action?: { label: string; run: () => void }; ms?: number; error?: boolean };

export function toast(t: Toast) {
  window.dispatchEvent(new CustomEvent<Toast>("mail:toast", { detail: t }));
}
