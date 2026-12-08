// Owned by "5 · Reading". Settings › Storage: PDFs in RustFS (VITA-115).
import { Card, CardHeader, Chip, KpiCard } from "@/components/ui/primitives";
import { storage, storageConfig } from "@/lib/storage";
import { maxUploadBytes } from "@/server/reading/upload";
import { StorageMaxUpload } from "@/components/reading/StorageMaxUpload";

function mb(n: number) {
  return n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(2)} GB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export async function StorageSection() {
  const cfg = storageConfig();
  const max = await maxUploadBytes();
  let objects: { key: string; size: number }[] = [];
  let error: string | null = null;
  try {
    objects = await storage().list("books/");
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const used = objects.reduce((n, o) => n + o.size, 0);
  const pdfs = objects.filter((o) => o.key.endsWith("/original.pdf")).length;
  const endpoint = cfg.endpoint.replace(/\/\/[^@/]*@/, "//");
  return (
    <Card>
      <CardHeader
        title="Storage"
        titleClassName="text-text"
        right={
          <Chip tone={error ? "accent" : "ok"} dot>
            {error ? "Not reachable" : "Connected"}
          </Chip>
        }
      />
      <div className="flex flex-col gap-5">
        <p className="text-muted m-0 text-sm">
          PDFs, covers, page text and summaries live in RustFS (S3-compatible), not in Postgres. It is only reachable inside the Docker network.
        </p>
        {error ? (
          <p className="text-accent m-0 text-sm">{error}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-4">
            <KpiCard label="Used" value={mb(used)} />
            <KpiCard label="PDFs" value={pdfs} />
            <KpiCard label="Files" value={objects.length} />
          </div>
        )}
        <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 font-mono text-xs">
          <dt className="text-muted">Endpoint</dt>
          <dd className="m-0 break-all">{endpoint}</dd>
          <dt className="text-muted">Bucket</dt>
          <dd className="m-0">{cfg.bucket}</dd>
          <dt className="text-muted">Credentials</dt>
          <dd className="m-0">{cfg.accessKeyId && cfg.secretAccessKey ? "set" : "not set"}</dd>
        </dl>
        <StorageMaxUpload initialMb={Math.round(max / 1024 / 1024)} />
        <p className="text-muted m-0 text-xs">
          Other S3 stores (AWS S3, Cloudflare R2, MinIO) work too: set S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY and S3_BUCKET.
        </p>
      </div>
    </Card>
  );
}
