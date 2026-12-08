// Owned by milestone "5 · Reading" (VITA-115). Object storage for PDFs and derived files.
// RustFS (S3-compatible) runs next to the app and is only reachable on the internal network.
// Because it is plain S3, AWS S3, Cloudflare R2 or MinIO work too: set S3_ENDPOINT,
// S3_ACCESS_KEY, S3_SECRET_KEY and S3_BUCKET (optional S3_REGION, default us-east-1).
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  CopyObjectCommand,
  S3Client,
  NoSuchKey,
  NotFound,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { Readable } from "node:stream";

export type StoredObject = { key: string; size: number; lastModified?: Date };

export type GetResult = {
  body: Readable;
  /** Bytes in this response. */
  contentLength: number;
  /** Full object size. */
  totalSize: number;
  contentType?: string;
  /** e.g. "bytes 0-65535/1234567" when a range was requested. */
  contentRange?: string;
  etag?: string;
};

export interface Storage {
  /** Uploads a buffer, string or stream. Streams go through multipart upload, nothing is buffered whole. */
  put(key: string, body: Buffer | string | Readable, contentType?: string): Promise<void>;
  /** Reads an object, optionally a byte range `{start, end}` (end inclusive). */
  get(key: string, range?: { start: number; end?: number }): Promise<GetResult | null>;
  getBuffer(key: string): Promise<Buffer | null>;
  head(key: string): Promise<{ size: number; contentType?: string; etag?: string } | null>;
  copy(from: string, to: string): Promise<void>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<number>;
  list(prefix?: string): Promise<StoredObject[]>;
  ensureBucket(): Promise<void>;
}

const DEFAULT_CREDENTIAL = "rustfsadmin";
/** Well-known values: RustFS defaults and the local dev compose fallbacks. Refused in production. */
const KNOWN_CREDENTIALS = new Set([DEFAULT_CREDENTIAL, "houston", "houston-secret", "minioadmin"]);

export function storageConfig() {
  // Scripts and the worker run outside Next.js, which normally loads .env.
  if (!process.env.S3_ACCESS_KEY) {
    try {
      process.loadEnvFile(".env");
    } catch {}
  }
  return {
    endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9010",
    accessKeyId: process.env.S3_ACCESS_KEY ?? "",
    secretAccessKey: process.env.S3_SECRET_KEY ?? "",
    bucket: process.env.S3_BUCKET ?? "command-center",
    region: process.env.S3_REGION ?? "us-east-1",
  };
}

/** The app refuses to use RustFS with its well-known default credentials. */
export function assertSafeCredentials() {
  const c = storageConfig();
  if (!c.accessKeyId || !c.secretAccessKey) throw new Error("S3_ACCESS_KEY / S3_SECRET_KEY are not set.");
  if (c.accessKeyId === DEFAULT_CREDENTIAL || c.secretAccessKey === DEFAULT_CREDENTIAL)
    throw new Error("RustFS uses the default credentials (rustfsadmin). Set S3_ACCESS_KEY / S3_SECRET_KEY to generated values.");
  if (process.env.NODE_ENV === "production" && (KNOWN_CREDENTIALS.has(c.accessKeyId) || KNOWN_CREDENTIALS.has(c.secretAccessKey)))
    throw new Error(
      "RustFS uses well-known credentials. Set S3_ACCESS_KEY / S3_SECRET_KEY (Coolify: SERVICE_USER_RUSTFS / SERVICE_PASSWORD_RUSTFS).",
    );
}

class S3Storage implements Storage {
  private client: S3Client;
  private bucket: string;
  private bucketReady: Promise<void> | null = null;

  constructor() {
    const c = storageConfig();
    this.bucket = c.bucket;
    this.client = new S3Client({
      endpoint: c.endpoint,
      region: c.region,
      forcePathStyle: true,
      credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
      // RustFS / MinIO don't need the newer default checksums; keeps streaming uploads simple.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  ensureBucket() {
    if (!this.bucketReady) {
      this.bucketReady = (async () => {
        assertSafeCredentials();
        try {
          await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
        } catch {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        }
      })().catch((e) => {
        this.bucketReady = null;
        throw e;
      });
    }
    return this.bucketReady;
  }

  async put(key: string, body: Buffer | string | Readable, contentType?: string) {
    await this.ensureBucket();
    const upload = new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: body, ContentType: contentType },
      // 8 MB parts, 2 in flight: memory stays ~16 MB for any file size.
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      leavePartsOnError: false,
    });
    await upload.done();
  }

  async get(key: string, range?: { start: number; end?: number }): Promise<GetResult | null> {
    await this.ensureBucket();
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: range ? `bytes=${range.start}-${range.end ?? ""}` : undefined,
        }),
      );
      const total = res.ContentRange ? Number(res.ContentRange.split("/")[1]) : (res.ContentLength ?? 0);
      return {
        body: res.Body as Readable,
        contentLength: res.ContentLength ?? 0,
        totalSize: total,
        contentType: res.ContentType,
        contentRange: res.ContentRange,
        etag: res.ETag,
      };
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async getBuffer(key: string) {
    const r = await this.get(key);
    if (!r) return null;
    const chunks: Buffer[] = [];
    for await (const c of r.body) chunks.push(Buffer.from(c));
    return Buffer.concat(chunks);
  }

  async head(key: string) {
    await this.ensureBucket();
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, contentType: r.ContentType, etag: r.ETag };
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async copy(from: string, to: string) {
    await this.ensureBucket();
    await this.client.send(
      new CopyObjectCommand({ Bucket: this.bucket, Key: to, CopySource: `${this.bucket}/${encodeURIComponent(from).replace(/%2F/g, "/")}` }),
    );
  }

  async delete(key: string) {
    await this.ensureBucket();
    // RustFS (1.0.0-alpha) acknowledges a single DeleteObject on some keys without removing
    // the object; the batch call works reliably, so use it for single deletes too.
    const r = await this.client.send(
      new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: [{ Key: key }], Quiet: true } }),
    );
    if (r.Errors?.length) throw new Error(`Delete failed: ${r.Errors[0].Message ?? r.Errors[0].Code}`);
  }

  async deletePrefix(prefix: string) {
    const objs = await this.list(prefix);
    for (let i = 0; i < objs.length; i += 1000) {
      const batch = objs.slice(i, i + 1000);
      await this.client.send(
        new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: batch.map((o) => ({ Key: o.key })), Quiet: true } }),
      );
    }
    return objs.length;
  }

  async list(prefix?: string) {
    await this.ensureBucket();
    const out: StoredObject[] = [];
    let token: string | undefined;
    do {
      const r = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const o of r.Contents ?? []) if (o.Key) out.push({ key: o.Key, size: o.Size ?? 0, lastModified: o.LastModified });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
}

function isNotFound(e: unknown) {
  if (e instanceof NoSuchKey || e instanceof NotFound) return true;
  const any = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return any?.name === "NoSuchKey" || any?.name === "NotFound" || any?.$metadata?.httpStatusCode === 404;
}

const g = globalThis as unknown as { __storage?: Storage };
export function storage(): Storage {
  if (!g.__storage) g.__storage = new S3Storage();
  return g.__storage;
}

/** Object layout (VITA-115). */
export const bookKeys = {
  prefix: (id: number) => `books/${id}/`,
  original: (id: number) => `books/${id}/original.pdf`,
  cover: (id: number) => `books/${id}/cover.webp`,
  pages: (id: number) => `books/${id}/text/pages.jsonl`,
  outline: (id: number) => `books/${id}/outline.json`,
  summary: (id: number, hash: string) => `books/${id}/summaries/${hash}.json`,
  upload: (token: string) => `uploads/${token}.pdf`,
};
