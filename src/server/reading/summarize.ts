// summarize_file (VITA-116): server-side map-reduce with Claude when a key is set,
// cached in RustFS under books/{id}/summaries/{hash}.json. Without a key, Claude Desktop
// gets the outline plus the first chunk and pages through get_file_text itself.
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type Anthropic from "@anthropic-ai/sdk";
import { db } from "@/db";
import { summaryJobs } from "@/db/schema";
import { bookKeys, storage } from "@/lib/storage";
import { getBookRow, type Book } from "./books";
import { getOutline, getPagesText, withMarkers } from "./text";
import { costUsd, getAnthropic, HAIKU, SONNET, textOf } from "./anthropic";

export type SummaryScope = "whole" | "chapter" | "pages";
export type SummaryLength = "short" | "medium" | "detailed";
export type SummaryRequest = {
  scope: SummaryScope;
  chapter?: number | string;
  fromPage?: number;
  toPage?: number;
  length: SummaryLength;
  focus?: string;
};

const CHUNK_PAGES = 15;
const PARALLEL = 4;
const WAIT_MS = 45_000;

const LENGTH_HINT: Record<SummaryLength, string> = {
  short: "5 bullet points at most, one line each",
  medium: "about 250-400 words, short paragraphs or bullets",
  detailed: "a detailed summary of about 800-1200 words with section headings",
};

export type SummaryResult = {
  summary: string;
  pages: [number, number];
  scopeLabel: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  createdAt: string;
};

/** Resolves the page range for a request. */
async function rangeFor(book: Book, req: SummaryRequest): Promise<{ from: number; to: number; label: string }> {
  const total = book.pages ?? 0;
  if (req.scope === "pages") {
    const from = Math.max(1, Math.round(req.fromPage ?? 1));
    const to = Math.min(total, Math.round(req.toPage ?? from));
    if (to < from) throw new Error(`Invalid page range (book has ${total} pages).`);
    return { from, to, label: `pages ${from}–${to}` };
  }
  if (req.scope === "chapter") {
    const { chapters } = await getOutline(book.id, book.pages);
    const ref = req.chapter;
    const c =
      typeof ref === "number" || /^\d+$/.test(String(ref ?? ""))
        ? chapters.find((x) => x.index === Number(ref))
        : chapters.find((x) => x.title.toLowerCase().includes(String(ref ?? "").toLowerCase()));
    if (!c) throw new Error("Chapter not found. Call get_file_outline for chapter numbers.");
    return { from: c.startPage, to: c.endPage, label: `chapter "${c.title}"` };
  }
  return { from: 1, to: total, label: "the whole document" };
}

function hashFor(book: Book, req: SummaryRequest, from: number, to: number) {
  return createHash("sha256")
    .update(JSON.stringify({ v: 1, text: book.sha256 ?? book.id, from, to, length: req.length, focus: req.focus?.trim().toLowerCase() ?? "" }))
    .digest("hex")
    .slice(0, 32);
}

export type SummarizeOutcome =
  | { status: "done"; cached: boolean; result: SummaryResult; jobId?: number; bookId?: number }
  | { status: "running"; jobId: number; doneChunks: number; totalChunks: number }
  | { status: "no_key"; outline: unknown; firstChunk: string; pages: [number, number]; instructions: string }
  | { status: "unavailable"; message: string };

export async function summarizeFile(bookId: number, req: SummaryRequest): Promise<SummarizeOutcome> {
  const book = await getBookRow(bookId);
  if (!book) throw new Error("File not found.");
  if (book.textStatus === "pending") return { status: "unavailable", message: "The PDF is still being processed. Try again in a minute." };
  if (book.textStatus === "no_text")
    return { status: "unavailable", message: "This PDF is a scan without a text layer, so there is no text to summarize (OCR is not supported yet)." };
  if (book.textStatus !== "ready") return { status: "unavailable", message: `Text extraction failed: ${book.textError ?? "unknown error"}` };

  const { from, to, label } = await rangeFor(book, req);
  const hash = hashFor(book, req, from, to);
  const s = storage();
  const cached = await s.getBuffer(bookKeys.summary(bookId, hash));
  if (cached) return { status: "done", cached: true, result: JSON.parse(cached.toString("utf8")) };

  const client = await getAnthropic();
  if (!client) {
    const pages = (await getPagesText(bookId)) ?? [];
    const end = Math.min(to, from + CHUNK_PAGES - 1);
    return {
      status: "no_key",
      outline: await getOutline(bookId, book.pages),
      firstChunk: withMarkers(pages, from, end),
      pages: [from, to],
      instructions:
        `No Anthropic key is set in Settings, so summarize it yourself: read ${label} (pages ${from}–${to}) with get_file_text ` +
        `in steps of up to 20 pages (the first ${end - from + 1} pages are included here), then write the summary with page references like "(p. 12–14)".`,
    };
  }

  // Reuse a running job for the same request.
  const [running] = await db
    .select()
    .from(summaryJobs)
    .where(and(eq(summaryJobs.bookId, bookId), eq(summaryJobs.hash, hash), eq(summaryJobs.status, "running")))
    .orderBy(desc(summaryJobs.id))
    .limit(1);
  const jobId = running?.id ?? (await startJob(client, book, req, { from, to, label, hash }));
  return waitForJob(jobId, WAIT_MS);
}

async function startJob(
  client: Anthropic,
  book: Book,
  req: SummaryRequest,
  r: { from: number; to: number; label: string; hash: string },
): Promise<number> {
  const chunks: [number, number][] = [];
  for (let p = r.from; p <= r.to; p += CHUNK_PAGES) chunks.push([p, Math.min(r.to, p + CHUNK_PAGES - 1)]);
  const [job] = await db.insert(summaryJobs).values({ bookId: book.id, hash: r.hash, totalChunks: chunks.length + 1 }).returning();
  // Runs in the background of the web process; progress is persisted for get_summary_status.
  void runJob(client, book, req, r, chunks, job.id);
  return job.id;
}

async function runJob(
  client: Anthropic,
  book: Book,
  req: SummaryRequest,
  r: { from: number; to: number; label: string; hash: string },
  chunks: [number, number][],
  jobId: number,
) {
  let inTok = 0;
  let outTok = 0;
  let cost = 0;
  const track = async (model: string, usage: { input_tokens: number; output_tokens: number }, chunkDone: boolean) => {
    inTok += usage.input_tokens;
    outTok += usage.output_tokens;
    cost += costUsd(model, usage.input_tokens, usage.output_tokens);
    await db
      .update(summaryJobs)
      .set({
        inputTokens: inTok,
        outputTokens: outTok,
        costUsd: cost,
        ...(chunkDone ? { doneChunks: sqlInc() } : {}),
      })
      .where(eq(summaryJobs.id, jobId));
  };
  try {
    const pages = (await getPagesText(book.id)) ?? [];
    const focus = req.focus?.trim() ? `Focus: ${req.focus.trim()}.` : "";
    const doc = `"${book.title}"${book.author ? ` by ${book.author}` : ""}`;

    // Map: Haiku, max 4 chunks in parallel.
    const notes: string[] = new Array(chunks.length);
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const i = next++;
        const [a, b] = chunks[i];
        const res = await client.messages.create({
          model: HAIKU,
          max_tokens: 4000,
          output_config: { effort: "low" },
          messages: [
            {
              role: "user",
              content:
                `Below are pages ${a}-${b} of ${doc}, with page markers. Write dense notes of the key points, claims, ` +
                `methods, numbers and definitions on these pages. Put the page reference after each point, like (p. ${a}) or (p. ${a}–${a + 1}). ` +
                `${focus} Notes only, no preamble.\n\n${withMarkers(pages, a, b)}`,
            },
          ],
        });
        notes[i] = `[pages ${a}-${b}]\n${textOf(res.content)}`;
        await track(HAIKU, res.usage, true);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, chunks.length) }, worker));

    // Reduce: one Sonnet pass.
    const final = await client.beta.messages.create({
      model: SONNET,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      messages: [
        {
          role: "user",
          content:
            `These are page-referenced notes on ${r.label} (pages ${r.from}–${r.to}) of ${doc}.\n\n${notes.join("\n\n")}\n\n` +
            `Write the summary: ${LENGTH_HINT[req.length]}. ${focus} Keep page references in the form (p. 142–145). ` +
            "Use Markdown. Start directly with the summary, no preamble.",
        },
      ],
    });
    if (final.stop_reason === "refusal") throw new Error("The model declined to summarize this text.");
    await track(final.model, final.usage, true);

    const result: SummaryResult = {
      summary: textOf(final.content).trim(),
      pages: [r.from, r.to],
      scopeLabel: r.label,
      model: `${HAIKU} + ${final.model}`,
      inputTokens: inTok,
      outputTokens: outTok,
      costUsd: Math.round(cost * 10000) / 10000,
      createdAt: new Date().toISOString(),
    };
    await storage().put(bookKeys.summary(book.id, r.hash), JSON.stringify(result), "application/json");
    await db.update(summaryJobs).set({ status: "done", finishedAt: new Date() }).where(eq(summaryJobs.id, jobId));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[reading] summary job ${jobId} failed:`, msg);
    await db.update(summaryJobs).set({ status: "failed", error: msg.slice(0, 500), finishedAt: new Date() }).where(eq(summaryJobs.id, jobId));
  }
}

/**
 * Returns the job's Anthropic usage exactly once (the first caller wins), for the mcp_calls log.
 * Later calls (polling, cache hits) get null.
 */
export async function claimJobUsage(jobId: number): Promise<{ inputTokens: number; outputTokens: number; costUsd: number } | null> {
  const [row] = await db
    .update(summaryJobs)
    .set({ usageLogged: true })
    .where(and(eq(summaryJobs.id, jobId), eq(summaryJobs.status, "done"), eq(summaryJobs.usageLogged, false)))
    .returning({ inputTokens: summaryJobs.inputTokens, outputTokens: summaryJobs.outputTokens, costUsd: summaryJobs.costUsd });
  return row ? { inputTokens: row.inputTokens, outputTokens: row.outputTokens, costUsd: Math.round(row.costUsd * 10000) / 10000 } : null;
}

const sqlInc = () => sql`${summaryJobs.doneChunks} + 1`;

export async function summaryStatus(jobId: number): Promise<SummarizeOutcome | { status: "failed"; error: string }> {
  const [job] = await db.select().from(summaryJobs).where(eq(summaryJobs.id, jobId));
  if (!job) throw new Error("Job not found.");
  if (job.status === "failed") return { status: "failed", error: job.error ?? "unknown error" };
  if (job.status === "done") {
    const buf = await storage().getBuffer(bookKeys.summary(job.bookId, job.hash));
    if (buf) return { status: "done", cached: false, result: JSON.parse(buf.toString("utf8")), jobId: job.id, bookId: job.bookId };
  }
  return { status: "running", jobId: job.id, doneChunks: job.doneChunks, totalChunks: job.totalChunks };
}

async function waitForJob(jobId: number, ms: number) {
  const until = Date.now() + ms;
  for (;;) {
    const s = await summaryStatus(jobId);
    if (s.status === "failed") throw new Error(`Summary failed: ${s.error}`);
    if (s.status !== "running" || Date.now() > until) return s as SummarizeOutcome;
    await new Promise((r) => setTimeout(r, 1500));
  }
}
