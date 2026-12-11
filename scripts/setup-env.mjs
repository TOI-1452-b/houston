// Writes a .env for local development with random secrets. Never overwrites an existing .env.
// DB_NAME=houston_mail pnpm setup:env  -> uses its own database and its own storage bucket (houston-mail),
// so parallel worktrees never share book files (`books/{id}/…` ids start at 1 in every database).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

if (existsSync(".env")) {
  console.log(".env already exists, leaving it alone.");
  process.exit(0);
}
const rnd = () => randomBytes(48).toString("base64");
const db = process.env.DB_NAME || "houston";
// S3 bucket names allow only a-z, 0-9, "-" and ".", 3 to 63 characters.
const bucket = db.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63).padEnd(3, "0");
const out = readFileSync(".env.example", "utf8")
  .replace(/^BETTER_AUTH_SECRET=.*/m, `BETTER_AUTH_SECRET=${rnd()}`)
  .replace(/^ENCRYPTION_KEY=.*/m, `ENCRYPTION_KEY=${rnd()}`)
  .replace(/^DATABASE_URL=.*/m, `DATABASE_URL=postgres://houston:houston@localhost:5433/${db}`)
  .replace(/^S3_BUCKET=.*/m, `S3_BUCKET=${bucket}`);
writeFileSync(".env", out);
console.log(`Wrote .env (database: ${db}, bucket: ${bucket}).`);
