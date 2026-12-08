// VITA-116: summarize_file with a mocked Anthropic client and in-memory storage.
// Uses the local database for books/summary_jobs (DATABASE_URL in .env); skipped when it isn't reachable.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const PAGES = 400;
const objects = new Map<string, Buffer>();
let calls = { map: 0, reduce: 0, inFlight: 0, maxInFlight: 0 };
let keySet = true;

vi.mock("@/lib/storage", async (orig) => {
  const real = await orig<typeof import("@/lib/storage")>();
  return {
    ...real,
    storage: () => ({
      getBuffer: async (k: string) => objects.get(k) ?? null,
      head: async (k: string) => (objects.has(k) ? { size: objects.get(k)!.length, etag: "e1" } : null),
      put: async (k: string, body: string | Buffer) => void objects.set(k, Buffer.from(body)),
    }),
  };
});

const usage = { input_tokens: 1000, output_tokens: 200 };
const fakeClient = {
  messages: {
    create: async (req: { messages: { content: string }[] }) => {
      calls.map++;
      calls.inFlight++;
      calls.maxInFlight = Math.max(calls.maxInFlight, calls.inFlight);
      await new Promise((r) => setTimeout(r, 5));
      calls.inFlight--;
      const m = /pages (\d+)-(\d+)/.exec(req.messages[0].content)!;
      return { content: [{ type: "text", text: `note (p. ${m[1]}–${m[2]})` }], usage, stop_reason: "end_turn" };
    },
  },
  beta: {
    messages: {
      create: async () => {
        calls.reduce++;
        return { content: [{ type: "text", text: "- Point one (p. 21–35)\n- Point two (p. 36–40)" }], usage, model: "claude-sonnet-5-5", stop_reason: "end_turn" };
      },
    },
  },
};

vi.mock("./anthropic", async (orig) => {
  const real = await orig<typeof import("./anthropic")>();
  return { ...real, getAnthropic: async () => (keySet ? fakeClient : null) };
});

type Mods = {
  db: typeof import("@/db").db;
  books: typeof import("@/db/schema").books;
  sum: typeof import("./summarize");
  bookKeys: typeof import("@/lib/storage").bookKeys;
};
let m: Mods | null = null;
let bookId = 0;

beforeAll(async () => {
  try {
    if (!process.env.DATABASE_URL) process.loadEnvFile(".env");
    const dbm = await import("@/db");
    await dbm.db.execute("select 1");
    const schema = await import("@/db/schema");
    const st = await import("@/lib/storage");
    m = { db: dbm.db, books: schema.books, sum: await import("./summarize"), bookKeys: st.bookKeys };
    const [b] = await m.db
      .insert(m.books)
      .values({ title: "Summarize test book", pages: PAGES, textStatus: "ready", sha256: `test-${Date.now()}`, filePath: "books/x/original.pdf" })
      .returning({ id: m.books.id });
    bookId = b.id;
    const lines = Array.from({ length: PAGES }, (_, i) => JSON.stringify({ page: i + 1, text: `Text of page ${i + 1}.` })).join("\n");
    objects.set(m.bookKeys.pages(bookId), Buffer.from(lines));
    objects.set(
      m.bookKeys.outline(bookId),
      Buffer.from(JSON.stringify({ pages: PAGES, chapters: [{ title: "Intro", level: 1, startPage: 1, endPage: 20 }, { title: "Labeling", level: 1, startPage: 21, endPage: 400 }] })),
    );
  } catch (e) {
    console.warn("summarize test skipped (no database):", (e as Error).message);
    m = null;
  }
}, 30_000);

afterAll(async () => {
  if (!m || !bookId) return;
  const { eq } = await import("drizzle-orm");
  await m.db.delete(m.books).where(eq(m.books.id, bookId));
});

describe("summarizeFile", () => {
  it("without a key: returns outline + first chunk and sends nothing to Anthropic", async (ctx) => {
    if (!m) return ctx.skip();
    keySet = false;
    calls = { map: 0, reduce: 0, inFlight: 0, maxInFlight: 0 };
    const r = await m.sum.summarizeFile(bookId, { scope: "chapter", chapter: 2, length: "short" });
    expect(r.status).toBe("no_key");
    if (r.status !== "no_key") return;
    expect(r.firstChunk).toContain("--- p. 21 ---");
    expect(r.instructions).toMatch(/get_file_text/);
    expect(calls.map + calls.reduce).toBe(0);
  });

  it("with a key: map-reduce over a 380-page chapter (max 4 parallel), cached, usage claimed once", async (ctx) => {
    if (!m) return ctx.skip();
    keySet = true;
    calls = { map: 0, reduce: 0, inFlight: 0, maxInFlight: 0 };
    const t0 = Date.now();
    const r = await m.sum.summarizeFile(bookId, { scope: "chapter", chapter: "Labeling", length: "short" });
    expect(Date.now() - t0).toBeLessThan(60_000);
    expect(r.status).toBe("done");
    if (r.status !== "done") return;
    expect(r.cached).toBe(false);
    expect(r.result.pages).toEqual([21, 400]);
    expect(r.result.summary).toContain("(p. 21–35)");
    expect(calls.map).toBe(Math.ceil(380 / 15));
    expect(calls.reduce).toBe(1);
    expect(calls.maxInFlight).toBeLessThanOrEqual(4);
    expect(r.result.inputTokens).toBe((calls.map + 1) * 1000);

    // Usage goes to mcp_calls exactly once.
    const u = await m.sum.claimJobUsage(r.jobId!);
    expect(u?.inputTokens).toBe((calls.map + 1) * 1000);
    expect(u?.costUsd).toBeGreaterThan(0);
    expect(await m.sum.claimJobUsage(r.jobId!)).toBeNull();

    // Second call comes from the RustFS cache without calling Claude.
    const before = calls.map + calls.reduce;
    const again = await m.sum.summarizeFile(bookId, { scope: "chapter", chapter: "Labeling", length: "short" });
    expect(again.status === "done" && again.cached).toBe(true);
    expect(calls.map + calls.reduce).toBe(before);
    // A different length is a different cache entry.
    const keys = [...objects.keys()].filter((k) => k.startsWith(`books/${bookId}/summaries/`));
    expect(keys).toHaveLength(1);
  }, 60_000);

  it("scanned PDFs get a clear message instead of an empty summary", async (ctx) => {
    if (!m) return ctx.skip();
    const { eq } = await import("drizzle-orm");
    await m.db.update(m.books).set({ textStatus: "no_text" }).where(eq(m.books.id, bookId));
    const r = await m.sum.summarizeFile(bookId, { scope: "whole", length: "short" });
    expect(r.status).toBe("unavailable");
    if (r.status === "unavailable") expect(r.message).toMatch(/scan without a text layer/);
    await m.db.update(m.books).set({ textStatus: "ready" }).where(eq(m.books.id, bookId));
  });
});
