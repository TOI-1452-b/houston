// Who in a mail becomes a contact (pure, unit-tested in participants.test.ts).
// Received mail: the sender. Sent mail: the To / Cc recipients. Never one of my own addresses,
// never the Cc'd strangers of received mail (mass mails would flood the list), never drafts,
// spam or trash.
import type { MailAddress, MailFolder } from "@/db/schema/mail";
import { normalizeAddress } from "@/server/mail/addresses";

export type ParticipantMail = {
  fromMe: boolean;
  folder: MailFolder;
  fromAddress: string;
  fromName: string | null;
  isNoreply?: boolean;
  listId?: string | null;
  to: MailAddress[];
  cc: MailAddress[];
};

export type Participant = {
  address: string;
  name: string | null;
  /** received = they wrote to me · sent = I wrote to them. */
  direction: "received" | "sent";
  kind: "person" | "list" | "noreply";
};

const SKIP_FOLDERS: MailFolder[] = ["drafts", "spam", "trash"];
const plausible = (a: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a);

export function participantsOf(m: ParticipantMail, mine: Set<string>): Participant[] {
  if (SKIP_FOLDERS.includes(m.folder)) return [];
  if (!m.fromMe) {
    const a = normalizeAddress(m.fromAddress || "");
    if (!a || !plausible(a) || mine.has(a)) return [];
    return [{ address: a, name: m.fromName?.trim() || null, direction: "received", kind: m.listId ? "list" : m.isNoreply ? "noreply" : "person" }];
  }
  const out = new Map<string, Participant>();
  for (const r of [...(m.to ?? []), ...(m.cc ?? [])]) {
    const a = normalizeAddress(r.address || "");
    if (!a || !plausible(a) || mine.has(a) || out.has(a)) continue;
    out.set(a, { address: a, name: r.name?.trim() || null, direction: "sent", kind: "person" });
  }
  return [...out.values()];
}
