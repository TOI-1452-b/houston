// Admin CLI. `pnpm cli <command>` (dev) or `node dist/cli.mjs <command>` (container).
// Commands are added by the Auth & Setup milestone (e.g. reset-owner).
import { rotateMcpTokenPlain } from "./cli-helpers";

try {
  process.loadEnvFile?.(".env");
} catch {}

const [cmd] = process.argv.slice(2);

const commands: Record<string, () => Promise<void>> = {
  "mcp-token": async () => {
    console.log(await rotateMcpTokenPlain());
  },
};

async function main() {
  const fn = commands[cmd ?? ""];
  if (!fn) {
    console.log(`Usage: cli <${Object.keys(commands).join(" | ")}>`);
    process.exit(cmd ? 1 : 0);
  }
  await fn();
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
