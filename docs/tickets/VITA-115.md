# VITA-115 · PDF storage on RustFS: container, bucket, upload, text extraction, streaming

Milestone: 5 · Reading
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA.

## Goal

PDFs and everything derived from them (cover, page text, summaries) live in **RustFS**, an S3-compatible object store that runs as its own container next to the app. Postgres only holds metadata.

## Container (part of `docker-compose.yml`)

* Image `rustfs/rustfs` with a **pinned version** (no `latest`), command `/data`, `RUSTFS_VOLUMES=/data`, `RUSTFS_ADDRESS=0.0.0.0:9000`
* Credentials from Coolify magic variables: `RUSTFS_ACCESS_KEY=${SERVICE_USER_RUSTFS}`, `RUSTFS_SECRET_KEY=${SERVICE_PASSWORD_RUSTFS}`. Never the default `rustfsadmin`; the app refuses to start if the default is detected.
* Named volume `rustfs-data:/data` so files survive redeploys
* **Not public:** no domain, no published ports, console off. Only `web` and `worker` reach it over the internal network at `http://rustfs:9000`.
* Healthcheck; `web` and `worker` wait for it (`depends_on: condition: service_healthy`)
* On boot the app creates the bucket `command-center` if missing (S3 `CreateBucket`, path-style addressing, region `us-east-1`)

## Storage layer

* One `Storage` interface (`put`, `get` with byte range, `head`, `delete`, `deletePrefix`, `list`) with an S3 implementation (`@aws-sdk/client-s3` + `lib-storage` for multipart)
* Because it is plain S3, advanced users can point it at AWS S3, Cloudflare R2 or MinIO by overriding 4 env vars; documented, not required

## Object layout

```
books/{bookId}/original.pdf
books/{bookId}/cover.webp
books/{bookId}/text/pages.jsonl      one line per page: {page, text}
books/{bookId}/outline.json          chapters from the PDF outline with page ranges
books/{bookId}/summaries/{hash}.json cached summaries (see MCP summary ticket)
```

## Upload flow

1. Browser sends the file to `POST /api/books` (auth required). The app streams it straight into RustFS with multipart upload, no temp file on disk.
2. Checks: PDF magic bytes, max 200 MB (setting), SHA-256 computed while streaming. Same hash already stored → offer the existing book instead of a duplicate.
3. Row in `books`: id, title, author, object key, size, sha256, page count, `text_status` (`pending`, `ready`, `no_text`, `failed`), created at.
4. Worker job: read metadata and page count, extract text per page (pdf.js), build the outline, render the cover (see cover ticket). Scanned PDFs without a text layer get `no_text` (OCR is out of scope, noted for later).

## Reading flow

* `GET /api/books/{id}/file` streams the PDF from RustFS and supports HTTP `Range`, so pdf.js loads large books page by page
* Auth required; short private cache headers; no public or presigned URLs, since RustFS is not exposed

## Delete and backup

* Deleting a book removes the DB row and every object under `books/{bookId}/`
* Backup: the `rustfs-data` volume is part of the backup in the deploy ticket; README shows how to restore
* Settings page shows used storage and number of files

## Acceptance criteria

- [ ] `docker compose up` brings up RustFS with generated credentials; the bucket exists after first boot
- [ ] A 150 MB PDF uploads without the web container's memory going above \~200 MB
- [ ] Reader opens page 300 of a large PDF without downloading the whole file first (Range requests visible)
- [ ] Text for every page is in `pages.jsonl` after upload; `text_status` is correct for scanned PDFs
- [ ] RustFS is not reachable from outside the Docker network
- [ ] Deleting a book leaves no objects behind
