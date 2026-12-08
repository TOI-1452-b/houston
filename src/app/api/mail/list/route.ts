// Next page of the inbox list (infinite scroll). Same URL params as /mail.
import { parseInbox } from "@/components/mail/inbox-params";
import { listMail } from "@/server/mail/list";
import type { MailFolder } from "@/db/schema/mail";
import { mailInactive } from "../_guard";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const off = await mailInactive();
  if (off) return off;
  const sp = new URL(req.url).searchParams;
  const s = parseInbox(sp);
  const r = await listMail({
    box: s.box,
    account: s.account,
    folder: s.folder as MailFolder | null,
    filters: { unread: s.unread, toMe: s.toMe, attachments: s.attachments, vip: s.vip },
    sort: s.sort ?? undefined,
    q: s.q,
    offset: Math.max(0, Number(sp.get("offset")) || 0),
    limit: Math.min(200, Math.max(1, Number(sp.get("limit")) || 60)),
  });
  return Response.json(r);
}
