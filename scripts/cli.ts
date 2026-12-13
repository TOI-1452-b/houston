// Admin CLI. `pnpm cli <command>` (dev) or `node dist/cli.mjs <command>` (container).
import { resetOwner, rotateMcpTokenPlain } from "./cli-helpers";

try {
  process.loadEnvFile?.(".env");
} catch {}

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};

const commands: Record<string, () => Promise<void>> = {
  "mcp-token": async () => {
    console.log(await rotateMcpTokenPlain());
  },
  // Lost password without email access: `cli reset-owner [--email new@example.com] [--password ...]`
  "reset-owner": async () => {
    const r = await resetOwner({ email: flag("email"), password: flag("password") });
    console.log(
      `Owner reset. All sessions were signed out, two-factor is off, passkeys are removed and the MCP token is revoked.`,
    );
    console.log(`Email:    ${r.email}`);
    if (r.generated) console.log(`Password: ${r.password}   (change it in Settings › Security)`);
    console.log(
      `Claude Desktop needs a new MCP token: run \`cli mcp-token\` or rotate it in Settings › Claude and MCP.`,
    );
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
