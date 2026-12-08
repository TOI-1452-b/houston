// Applies SQL migrations from ./drizzle. Runs on every web start (scripts/start-web.mjs).
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

try {
  process.loadEnvFile?.(".env");
} catch {}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  // Create the database if it doesn't exist (handy for per-worktree local DBs).
  const u = new URL(url);
  const dbName = u.pathname.slice(1);
  const admin = postgres({ ...parse(u), database: "postgres", max: 1 });
  const exists = await admin`select 1 from pg_database where datname = ${dbName}`;
  if (exists.length === 0) await admin.unsafe(`create database "${dbName}"`);
  await admin.end();

  const client = postgres(url, { max: 1 });
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  await client.end();
  console.log("migrations applied");
}

function parse(u: URL) {
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    username: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
  };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
