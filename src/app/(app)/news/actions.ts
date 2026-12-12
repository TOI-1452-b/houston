"use server";
// Server actions for the News & urgent page (VITA-96). Same service calls as the MCP tools.
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { refresh } from "next/cache";
import { requireModule } from "@/server/guards";
import { ingestDue } from "@/server/news/feeds";
import { rescoreRecent } from "@/server/news/scoring";
import {
  listNews,
  makeTaskFromNews,
  saveNewsToReading,
  setDismissed,
  type ListNewsOpts,
} from "@/server/news/queries";
import { toFeedRow, type FeedRow } from "./format";

export async function loadFeedAction(opts: Pick<ListNewsOpts, "category" | "cursor">): Promise<{ items: FeedRow[]; nextCursor: string | null }> {
  await assertOwnerOrDevBypass();
  await requireModule("news");
  const page = await listNews({ ...opts, limit: 30 });
  return { items: await Promise.all(page.items.map(toFeedRow)), nextCursor: page.nextCursor };
}

export async function dismissAction(itemId: number) {
  await assertOwnerOrDevBypass();
  await requireModule("news");
  await setDismissed(itemId, true);
  refresh();
}

export async function restoreAction(itemId: number) {
  await assertOwnerOrDevBypass();
  await requireModule("news");
  await setDismissed(itemId, false);
  refresh();
}

export async function makeTaskAction(itemId: number, projectId: number | null, title: string) {
  await assertOwnerOrDevBypass();
  await requireModule("news");
  try {
    const task = await makeTaskFromNews(itemId, { projectId, title, actor: "user" });
    refresh();
    return { ok: true as const, taskId: task.id, projectId: task.projectId };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveToReadingAction(itemId: number) {
  await assertOwnerOrDevBypass();
  await requireModule("news");
  try {
    const r = await saveNewsToReading(itemId);
    return { ok: true as const, bookId: r.bookId };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function refreshFeedsAction() {
  await assertOwnerOrDevBypass();
  await requireModule("news");
  const results = await ingestDue({ force: true });
  refresh();
  return {
    added: results.reduce((n, r) => n + r.added, 0),
    failed: results.filter((r) => r.error).length,
  };
}

/** "Re-score last 24 h" (VITA-95): applies the saved prompt, rules and threshold to the last 24 h. */
export async function rescoreAction() {
  await assertOwnerOrDevBypass();
  await requireModule("news");
  try {
    const r = await rescoreRecent(24);
    refresh();
    return { ok: true as const, rescored: r.rescored, method: r.method, note: "note" in r ? r.note : undefined };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
  }
}
