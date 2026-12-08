// Writes a .env for local development with random secrets. Never overwrites an existing .env.
// DB_NAME=houston_mail pnpm setup:env  -> uses its own database (handy for parallel worktrees).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

if (existsSync(".env")) {
  console.log(".env already exists, leaving it alone.");
  process.exit(0);
}
const rnd = () => randomBytes(48).toString("base64");
const db = process.env.DB_NAME || "houston";
const out = readFileSync(".env.example", "utf8")
  .replace(/^BETTER_AUTH_SECRET=.*/m, `BETTER_AUTH_SECRET=${rnd()}`)
  .replace(/^ENCRYPTION_KEY=.*/m, `ENCRYPTION_KEY=${rnd()}`)
  .replace(/^DATABASE_URL=.*/m, `DATABASE_URL=postgres://houston:houston@localhost:5433/${db}`);
writeFileSync(".env", out);
console.log(`Wrote .env (database: ${db}).`);
