// Owned by "5 · Reading". Settings › Storage: PDFs in RustFS (VITA-115), plus note and mail attachments
// that live in the same bucket (QA SET-3).
import { Chip } from "@/components/ui/primitives";
import { SettingsBlock } from "@/components/settings/rows";
import { storage, storageConfig } from "@/lib/storage";
import { maxUploadBytes } from "@/server/reading/upload";
import { isPaper, listBooks } from "@/server/reading/books";
import { StorageMaxUpload } from "@/components/reading/StorageMaxUpload";

function mb(n: number) {
  return n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(2)} GB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export async function StorageSection() {
  const cfg = storageConfig();
  const max = await maxUploadBytes();
  let objects: { key: string; size: number }[] = [];
  let noteFiles: { key: string; size: number }[] = [];
  let mailFiles: { key: string; size: number }[] = [];
  let error: string | null = null;
  try {
    const store = storage();
    [objects, noteFiles, mailFiles] = await Promise.all([store.list("books/"), store.list("notes/"), store.list("mail/")]);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const sum = (list: { size: number }[]) => list.reduce((n, o) => n + o.size, 0);
  const readingBytes = sum(objects);
  const noteBytes = sum(noteFiles);
  const mailBytes = sum(mailFiles);
  const used = readingBytes + noteBytes + mailBytes;
  const fileCount = objects.length + noteFiles.length + mailFiles.length;
  // Usage bar: book PDFs, paper PDFs, and everything else (covers, page text, summaries).
  const pdfSize = new Map(
    objects.filter((o) => o.key.endsWith("/original.pdf")).map((o) => [Number(o.key.split("/")[1]), o.size]),
  );
  const all = await listBooks().catch(() => []);
  const papers = all.filter(isPaper);
  const bookCount = all.length - papers.length;
  const bytesOf = (list: typeof all) => list.reduce((n, b) => n + (pdfSize.get(b.id) ?? 0), 0);
  const paperBytes = bytesOf(papers);
  const bookBytes = bytesOf(all.filter((b) => !isPaper(b)));
  const otherBytes = Math.max(0, readingBytes - paperBytes - bookBytes);
  const pct = (n: number) => (used ? (n / used) * 100 : 0);
  const segments = [
    { label: "Books", bytes: bookBytes, color: "var(--color-text)" },
    { label: "Papers", bytes: paperBytes, color: "var(--color-ok)" },
    { label: "Covers, text, summaries", bytes: otherBytes, color: "var(--color-muted)" },
    { label: "Note attachments", bytes: noteBytes, color: "var(--color-blue)" },
    { label: "Mail attachments", bytes: mailBytes, color: "var(--color-violet)" },
  ];
  const endpoint = cfg.endpoint.replace(/\/\/[^@/]*@/, "//");
  return (
    <>
      <SettingsBlock
        id="storage-usage"
        title="Storage used"
        action={
          <Chip tone={error ? "accent" : "ok"} className={error ? "bg-bad-soft border-bad/40 text-bad" : undefined}>
            {error ? "Not reachable" : "Connected"}
          </Chip>
        }
      >
        <div className="flex flex-col gap-5">
          <p className="text-muted m-0 text-sm">
            PDFs, covers, page text, summaries and note and mail attachments live in RustFS (S3-compatible), not in
            Postgres. It is only reachable inside the Docker network.
          </p>
          {error ? (
            <p className="text-bad m-0 text-sm">{error}</p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="big text-[32px]">{mb(used)}</span>
                <span className="text-muted text-xs">
                  {bookCount} book{bookCount === 1 ? "" : "s"} and {papers.length} paper{papers.length === 1 ? "" : "s"},{" "}
                  <span className="num font-mono">{fileCount}</span> file{fileCount === 1 ? "" : "s"}
                </span>
              </div>
              <div
                className="bg-line flex h-1 overflow-hidden rounded-full"
                role="img"
                aria-label={segments.map((g) => `${g.label} ${mb(g.bytes)}`).join(", ")}
              >
                {segments.map((g) => (
                  <span
                    key={g.label}
                    className="block h-full"
                    style={{ width: `${pct(g.bytes)}%`, background: g.color }}
                  />
                ))}
              </div>
              <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-xs">
                {segments.map((g) => (
                  <li key={g.label} className="text-muted flex items-center gap-1.5">
                    <span className="inline-block size-2 rounded-xs" style={{ background: g.color }} />
                    {g.label} <span className="text-text-soft num font-mono text-[11px]">{mb(g.bytes)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-xs">
            <dt className="text-muted">Endpoint</dt>
            <dd className="m-0 font-mono break-all">{endpoint}</dd>
            <dt className="text-muted">Bucket</dt>
            <dd className="m-0 font-mono">{cfg.bucket}</dd>
            <dt className="text-muted">Credentials</dt>
            <dd className="m-0">{cfg.accessKeyId && cfg.secretAccessKey ? "Set" : "Not set"}</dd>
          </dl>
          <p className="text-muted m-0 text-xs">
            Other S3-compatible stores (AWS S3, Cloudflare R2, MinIO) work too: set their endpoint, keys and bucket in
            the server configuration.
          </p>
        </div>
      </SettingsBlock>
      <SettingsBlock>
        <StorageMaxUpload initialMb={Math.round(max / 1024 / 1024)} />
      </SettingsBlock>
    </>
  );
}
