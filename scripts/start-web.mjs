// Container entrypoint for `web`: migrate, seed (idempotent), then start Next.js.
import { spawnSync, spawn } from "node:child_process";

if (process.env.SERVICE_FQDN_WEB && !process.env.APP_URL?.startsWith("http")) {
  process.env.APP_URL = process.env.SERVICE_FQDN_WEB;
}

for (const step of ["dist/scripts/migrate.mjs", "dist/scripts/seed.mjs"]) {
  const r = spawnSync("node", [step], { stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`${step} failed`);
    process.exit(r.status ?? 1);
  }
}

const server = spawn("node", ["server.js"], { stdio: "inherit", env: { ...process.env, HOSTNAME: "0.0.0.0", PORT: "3000" } });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.kill(sig));
server.on("exit", (code) => process.exit(code ?? 0));
