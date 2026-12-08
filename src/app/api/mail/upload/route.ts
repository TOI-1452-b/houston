// Compose attachments: stored in RustFS right away, referenced by key in the outbox.
import { randomBytes } from "node:crypto";
import { getMailSettings } from "@/server/mail/settings";
import { putObject, uploadKey } from "@/server/mail/storage";
import { mailInactive } from "../_guard";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const off = await mailInactive();
  if (off) return off;
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file" }, { status: 400 });
  const max = (await getMailSettings()).sync.maxAttachmentMb * 1024 * 1024;
  if (file.size > max) return Response.json({ error: `Attachments are limited to ${Math.round(max / 1024 / 1024)} MB.` }, { status: 413 });
  const key = uploadKey(randomBytes(12).toString("hex"), file.name);
  try {
    await putObject(key, Buffer.from(await file.arrayBuffer()), file.type || "application/octet-stream");
  } catch {
    return Response.json({ error: "Storage is not reachable." }, { status: 502 });
  }
  return Response.json({ filename: file.name, contentType: file.type || "application/octet-stream", size: file.size, key });
}
