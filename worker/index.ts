// Worker process: runs scheduled jobs of active modules. Same codebase, separate process.
// Dev: `pnpm worker`. Prod: bundled to dist/worker.mjs.
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { workerHeartbeats } from "../src/db/schema";
import { getActiveModules } from "../src/server/dashboard";
import type { ModuleId } from "../src/lib/modules";
import type { Job } from "./types";
import { newsJobs } from "./jobs/news";
import { projectsJobs } from "./jobs/projects";
import { calendarJobs } from "./jobs/calendar";
import { mailJobs } from "./jobs/mail";
import { readingJobs } from "./jobs/reading";
import { assistantJobs } from "./jobs/assistant";
import { notesJobs } from "./jobs/notes";
import { notifyJobs, remindersJobs } from "./jobs/reminders";
import { analyticsJobs } from "./jobs/analytics";
import { connectionsJobs } from "./jobs/connections";
import { contactsJobs } from "./jobs/contacts";
import { agentsJobs } from "./jobs/agents";
import { assertSafeSecrets } from "../src/lib/secrets-guard";
import { assertSafeCredentials } from "../src/lib/storage";

// `module` may list several: the group runs while any of them is active.
const GROUPS: { module: ModuleId | ModuleId[]; jobs: Job[] }[] = [
  { module: "news", jobs: newsJobs },
  { module: "projects", jobs: projectsJobs },
  { module: "calendar", jobs: calendarJobs },
  { module: "mail", jobs: mailJobs },
  { module: "mail", jobs: contactsJobs },
  { module: "projects", jobs: agentsJobs },
  { module: "reading", jobs: readingJobs },
  { module: "assistant", jobs: assistantJobs },
  { module: "notes", jobs: notesJobs },
  { module: "reminders", jobs: remindersJobs },
  { module: "analytics", jobs: analyticsJobs },
  { module: ["calendar", "mail"], jobs: connectionsJobs },
  // Digest, task reminders and urgent news: whichever of their modules is on.
  { module: ["reminders", "projects", "news"], jobs: notifyJobs },
];

const HEALTH_FILE = join(tmpdir(), "houston-worker-heartbeat");
const lastRun = new Map<string, number>();
const running = new Set<string>();

async function beat(id: string, status: string, error?: string) {
  await db
    .insert(workerHeartbeats)
    .values({ id, lastStatus: status, lastError: error ?? null })
    .onConflictDoUpdate({
      target: workerHeartbeats.id,
      set: { lastRunAt: sql`now()`, lastStatus: status, lastError: error ?? null },
    });
}

async function tick() {
  let active: Set<ModuleId>;
  try {
    active = await getActiveModules();
  } catch (e) {
    console.error("[worker] cannot read modules", e);
    return;
  }
  const now = Date.now();
  for (const g of GROUPS) {
    if (![g.module].flat().some((m) => active.has(m))) continue;
    for (const job of g.jobs) {
      if (running.has(job.name)) continue;
      if (now - (lastRun.get(job.name) ?? 0) < job.everySeconds * 1000) continue;
      lastRun.set(job.name, now);
      running.add(job.name);
      job
        .run()
        .then(() => beat(job.name, "ok"))
        .catch((e) => {
          console.error(`[worker] ${job.name} failed`, e);
          return beat(job.name, "error", e instanceof Error ? e.message : String(e));
        })
        .finally(() => running.delete(job.name));
    }
  }
}

async function heartbeat() {
  console.log(`[worker] heartbeat ${new Date().toISOString()}`);
  await beat("heartbeat", "ok")
    // Container health check (docker-compose.yml) reads this file's age; only touched when the DB write worked.
    .then(() => writeFile(HEALTH_FILE, new Date().toISOString()))
    .catch((e) => console.error("[worker] heartbeat failed", e));
}

// On a fresh install the web container runs the migrations; wait for them instead of failing every tick.
async function waitForSchema() {
  for (let i = 0; ; i++) {
    try {
      const rows = await db.execute<{ ok: boolean }>(
        sql`select to_regclass('public.worker_heartbeats') is not null and to_regclass('public.dashboard_widgets') is not null as ok`,
      );
      if (rows[0]?.ok) return;
    } catch {
      // Database not reachable yet; retry.
    }
    if (i === 0) console.log("[worker] waiting for database migrations");
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

// Production guard (SEC-DEP-1, VITA-115): same checks as the web server, minus BETTER_AUTH_SECRET.
try {
  assertSafeSecrets({ auth: false });
  if (process.env.NODE_ENV === "production") assertSafeCredentials();
} catch (e) {
  console.error(`[worker] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

console.log("[worker] started");
// No top-level await: `pnpm worker` (tsx) compiles this file as CommonJS.
void waitForSchema().then(() => {
  void heartbeat();
  setInterval(heartbeat, 60_000);
  setInterval(tick, 5_000);
  void tick();
});
