import { CreateBucketCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/** Attachments in RustFS (S3 API) under mail/{accountId}/{messageId}/… (VITA-126). */
let client: S3Client | null = null;

function s3(): S3Client {
  client ??= new S3Client({
    endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9010",
    region: process.env.S3_REGION ?? "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? "houston",
      secretAccessKey: process.env.S3_SECRET_KEY ?? "houston-secret",
    },
  });
  return client;
}

const bucket = () => process.env.S3_BUCKET ?? "houston";

export function attachmentKey(accountId: number, messageId: number, idx: number, filename: string) {
  const safe = filename.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
  return `mail/${accountId}/${messageId}/${idx}-${safe}`;
}

export function uploadKey(token: string, filename: string) {
  const safe = filename.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
  return `mail/uploads/${token}/${safe}`;
}

export async function putObject(key: string, body: Buffer, contentType: string) {
  const put = () => s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
  try {
    await put();
  } catch (e) {
    if ((e as { name?: string }).name !== "NoSuchBucket") throw e;
    await s3().send(new CreateBucketCommand({ Bucket: bucket() }));
    await put();
  }
}

export async function getObject(key: string): Promise<{ body: Buffer; contentType: string | undefined }> {
  const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  const bytes = await res.Body!.transformToByteArray();
  return { body: Buffer.from(bytes), contentType: res.ContentType };
}

export async function deletePrefix(prefix: string) {
  const list = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix }));
  const keys = (list.Contents ?? []).map((o) => ({ Key: o.Key! }));
  if (keys.length) await s3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: keys } }));
}
