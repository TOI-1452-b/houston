// VITA-107: calls every registered MCP tool and fails if any response contains a secret value.
// Needs the local database (DATABASE_URL in .env); skipped when it isn't reachable.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
vi.mock("server-only", () => ({}));

type Mods = {
  db: typeof import("@/db").db;
  settings: typeof import("@/db/schema").settings;
  setSetting: typeof import("@/lib/settings").setSetting;
  SECRET_SETTING_KEYS: Set<string>;
  TOOL_GROUPS: typeof import("./registry").TOOL_GROUPS;
  runTool: typeof import("./server").runTool;
  resetRateLimit: () => void;
  toolPolicyViolation: typeof import("./guardrails").toolPolicyViolation;
};
let m: Mods | null = null;
let saved: { key: string; value: unknown; secret: boolean; updatedAt: Date }[] = [];
const SENTINEL = `S3NTINEL-${Math.random().toString(36).slice(2)}`;

beforeAll(async () => {
  try {
    if (!process.env.ENCRYPTION_KEY) process.loadEnvFile(".env");
    const dbm = await import("@/db");
    await dbm.db.execute("select 1");
    const schema = await import("@/db/schema");
    const lib = await import("@/lib/settings");
    const reg = await import("./registry");
    const srv = await import("./server");
    const gr = await import("./guardrails");
    m = {
      db: dbm.db,
      settings: schema.settings,
      setSetting: lib.setSetting,
      SECRET_SETTING_KEYS: lib.SECRET_SETTING_KEYS,
      TOOL_GROUPS: reg.TOOL_GROUPS,
      runTool: srv.runTool,
      resetRateLimit: gr.resetRateLimit,
      toolPolicyViolation: gr.toolPolicyViolation,
    };
    const { inArray } = await import("drizzle-orm");
    saved = await m.db.select().from(m.settings).where(inArray(m.settings.key, [...m.SECRET_SETTING_KEYS]));
    for (const k of m.SECRET_SETTING_KEYS) await m.setSetting(k, `${SENTINEL}-${k}`);
  } catch (e) {
    console.warn("secrets test skipped (no database):", (e as Error).message);
    m = null;
  }
}, 30_000);

afterAll(async () => {
  if (!m) return;
  const { inArray } = await import("drizzle-orm");
  await m.db.delete(m.settings).where(inArray(m.settings.key, [...m.SECRET_SETTING_KEYS]));
  if (saved.length) await m.db.insert(m.settings).values(saved);
});

/** Minimal valid-looking args from a zod shape (strings "1", numbers 1, enums first value). */
function sampleArgs(shape: z.ZodRawShape): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, s] of Object.entries(shape)) {
    let t = s as z.ZodType;
    while (t instanceof z.ZodOptional || t instanceof z.ZodNullable || t instanceof z.ZodDefault) t = (t as unknown as { unwrap(): z.ZodType }).unwrap();
    if (s instanceof z.ZodOptional) continue; // only required args
    if (t instanceof z.ZodString) out[k] = "1";
    else if (t instanceof z.ZodNumber) out[k] = 1;
    else if (t instanceof z.ZodBoolean) out[k] = false;
    else if (t instanceof z.ZodEnum) out[k] = t.options[0];
    else if (t instanceof z.ZodUnion) out[k] = 1;
    else out[k] = "1";
  }
  return out;
}

describe("MCP secrets guardrail", () => {
  it("no tool is a rotate_* tool or takes a secret-looking input", async (ctx) => {
    if (!m) return ctx.skip();
    for (const g of m.TOOL_GROUPS) for (const t of g.tools) expect(m.toolPolicyViolation(t), t.name).toBeNull();
  });

  it("scrubs a secret even when a tool returns it under a harmless key", async (ctx) => {
    if (!m) return ctx.skip();
    m.resetRateLimit();
    const leaky = {
      name: "leaky_test_tool",
      description: "test",
      input: {},
      handler: async () => ({ data: { note: `key is ${SENTINEL}-anthropic.apiKey`, apiKey: "x" } }),
    };
    const { payload } = await m.runTool(leaky, {});
    expect(JSON.stringify(payload)).not.toContain(SENTINEL);
    expect(JSON.stringify(payload)).not.toContain("apiKey");
  });

  it("destructive tools return a preview until confirm: true", async (ctx) => {
    if (!m) return ctx.skip();
    m.resetRateLimit();
    let ran = 0;
    const del = {
      name: "delete_test_thing",
      description: "test",
      input: {},
      destructive: true,
      preview: async () => ({ data: { thing: "Atlas", tasks: 3 }, link: "/projects/1" }),
      handler: async () => {
        ran++;
        return { data: { deleted: true } };
      },
    };
    const first = await m.runTool(del, {});
    expect(first.isError).toBe(true);
    expect(first.payload.wouldDelete).toEqual({ thing: "Atlas", tasks: 3 });
    expect(String(first.payload.link)).toMatch(/\/projects\/1$/);
    expect(ran).toBe(0);
    const second = await m.runTool(del, { confirm: true });
    expect(second.isError).toBe(false);
    expect(ran).toBe(1);
  });

  it("no tool response contains a secret value", async (ctx) => {
    if (!m) return ctx.skip();
    const leaks: string[] = [];
    for (const g of m.TOOL_GROUPS) {
      for (const t of g.tools) {
        m.resetRateLimit();
        // Writes are called with {} so the test never changes data; reads and delete previews with sample args.
        const args = t.readOnly || t.destructive ? sampleArgs(t.input) : {};
        const parsed = z.object(t.input).safeParse(args);
        if (!parsed.success && !t.destructive) continue;
        const { payload } = await m.runTool(t, args);
        const text = JSON.stringify(payload);
        if (text.includes(SENTINEL)) leaks.push(t.name);
        for (const v of [process.env.ENCRYPTION_KEY, process.env.BETTER_AUTH_SECRET, process.env.DATABASE_URL].filter(Boolean))
          if (text.includes(v as string)) leaks.push(`${t.name} (env)`);
      }
    }
    expect(leaks).toEqual([]);
  }, 60_000);
});
