// RustFS (S3-compatible) storage for note attachments: notes/{noteId}/{uuid}-{name}.
import { CreateBucketCommand, DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";

let client: S3Client | null = null;
let bucketReady: Promise<void> | null = null;

function s3() {
  client ??= new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? "", secretAccessKey: process.env.S3_SECRET_KEY ?? "" },
  });
  return client;
}

const bucket = () => process.env.S3_BUCKET ?? "houston";

function ensureBucket() {
  bucketReady ??= (async () => {
    try {
      await s3().send(new HeadBucketCommand({ Bucket: bucket() }));
    } catch {
      await s3()
        .send(new CreateBucketCommand({ Bucket: bucket() }))
        .catch(() => {});
    }
  })();
  return bucketReady;
}

export function attachmentKey(noteId: number, name: string) {
  const safe = name.replace(/[^\w.\- ]+/g, "_").slice(-120) || "file";
  return `notes/${noteId}/${randomUUID()}-${safe}`;
}

export async function putObject(key: string, body: Uint8Array, contentType: string) {
  await ensureBucket();
  await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
}

export async function getObject(key: string) {
  const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return r.Body ? (r.Body.transformToWebStream() as ReadableStream<Uint8Array>) : null;
}

export async function deleteObjects(keys: string[]) {
  if (!keys.length) return;
  await s3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: keys.map((Key) => ({ Key })) } }));
}
