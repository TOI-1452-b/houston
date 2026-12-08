// Recipient autocomplete for compose.
import { searchContacts } from "@/server/mail/conversations";
import { mailInactive } from "../_guard";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const off = await mailInactive();
  if (off) return off;
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 1) return Response.json({ contacts: [] });
  const contacts = await searchContacts(q, 8);
  return Response.json({ contacts: contacts.map((c) => ({ address: c.address, name: c.name })) });
}
