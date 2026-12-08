// Streams a stored attachment from RustFS (VITA-128: attachments open from RustFS).
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { mailMessages } from "@/db/schema/mail";
import { getObject } from "@/server/mail/storage";
import { mailInactive } from "../../../_guard";

export const dynamic = "force-dynamic";

// Types the browser may render inline; everything else downloads.
const INLINE = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain)$/i;

export async function GET(_req: Request, { params }: { params: Promise<{ messageId: string; idx: string }> }) {
  const off = await mailInactive();
  if (off) return off;
  const p = await params;
  const [m] = await db.select({ attachments: mailMessages.attachments }).from(mailMessages).where(eq(mailMessages.id, Number(p.messageId)));
  const a = m?.attachments.find((x) => x.idx === Number(p.idx));
  if (!a) return Response.json({ error: "Not found" }, { status: 404 });
  if (!a.key) return Response.json({ error: "This attachment isn't stored (too large or not synced yet)." }, { status: 404 });
  try {
    const obj = await getObject(a.key);
    const type = a.contentType || obj.contentType || "application/octet-stream";
    const disposition = INLINE.test(type) ? "inline" : "attachment";
    return new Response(new Uint8Array(obj.body), {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return Response.json({ error: "Storage is not reachable." }, { status: 502 });
  }
}
