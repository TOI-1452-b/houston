// POST: upload a PDF. Body = the raw file bytes (streamed into RustFS, never buffered whole),
// header `x-file-name`. Or JSON `{ "url": "https://arxiv.org/abs/..." }` to add by URL.
// GET: library.
import { Readable } from "node:stream";
import { listBooks } from "@/server/reading/books";
import { addBookFromUrl, ingestPdf, UploadError } from "@/server/reading/upload";
import { readingInactive } from "../guard";

export async function GET() {
  const off = await readingInactive();
  if (off) return off;
  return Response.json({ books: await listBooks() });
}

export async function POST(req: Request) {
  const off = await readingInactive();
  if (off) return off;
  try {
    if (req.headers.get("content-type")?.includes("application/json")) {
      const { url, title } = (await req.json()) as { url?: string; title?: string };
      if (!url) return Response.json({ error: "url is required" }, { status: 400 });
      const r = await addBookFromUrl(url, title);
      return Response.json(r, { status: r.duplicate ? 200 : 201 });
    }
    if (!req.body) return Response.json({ error: "Empty body." }, { status: 400 });
    const fileName = decodeURIComponent(req.headers.get("x-file-name") ?? "upload.pdf");
    const declared = Number(req.headers.get("content-length")) || null;
    const r = await ingestPdf(Readable.fromWeb(req.body as never), { fileName, declaredSize: declared });
    return Response.json(r, { status: r.duplicate ? 200 : 201 });
  } catch (e) {
    if (e instanceof UploadError) return Response.json({ error: e.message }, { status: e.status });
    console.error("[reading] upload failed", e);
    return Response.json({ error: e instanceof Error ? e.message : "Upload failed." }, { status: 500 });
  }
}
