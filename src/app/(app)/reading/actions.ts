"use server";
// Server actions for the Reading page. All writes go through the service layer (same as MCP).
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import * as svc from "@/server/reading/books";
import { addBookFromUrl } from "@/server/reading/upload";
import { berlinTime } from "@/server/reading/time";
import { setSetting } from "@/lib/settings";

type Result<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>, revalidate = true): Promise<Result<T>> {
  try {
    const data = await fn();
    if (revalidate) revalidatePath("/reading");
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Saves the reader position. Not revalidated: the reader keeps its own state. */
export async function savePosition(bookId: number, page: number) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await svc.setPosition(bookId, page);
    return { page: r.page, savedAt: berlinTime(r.savedAt), finished: r.finished };
  }, false);
}

export async function recordPageRead(bookId: number, page: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.recordPageRead(bookId, page), false);
}

export async function updateBookMeta(bookId: number, title: string, author: string) {
  await assertOwnerOrDevBypass();
  return run(() => svc.updateBook(bookId, { title, author }));
}

export async function togglePin(bookId: number, pin: boolean) {
  await assertOwnerOrDevBypass();
  return run(async () => void (pin ? await svc.pinBook(bookId) : await svc.unpinBook(bookId)));
}

export async function deleteBookAction(bookId: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.deleteBook(bookId));
}

export async function saveGoal(bookId: number, mode: "date" | "week" | "month", value: string) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    if (mode === "date") return svc.setGoal(bookId, { finishBy: value });
    return svc.setGoal(bookId, { pagesPerPeriod: Number(value), period: mode });
  });
}

export async function clearGoalAction(bookId: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.clearGoal(bookId));
}

export async function addHighlightAction(bookId: number, page: number, text: string) {
  await assertOwnerOrDevBypass();
  return run(() => svc.addHighlight(bookId, page, text));
}

export async function deleteHighlightAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(() => svc.deleteHighlight(id));
}

export async function coverAction(bookId: number, action: "page1" | "generate") {
  await assertOwnerOrDevBypass();
  return run(() => (action === "page1" ? svc.usePage1Cover(bookId) : svc.generateCover(bookId, true)));
}

export async function addFromUrlAction(url: string) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await addBookFromUrl(url);
    return { id: r.book.id, duplicate: r.duplicate };
  });
}

export async function setMaxUploadMb(mb: number) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    if (!Number.isFinite(mb) || mb < 1 || mb > 2000) throw new Error("Between 1 and 2000 MB.");
    await setSetting("reading.maxUploadMb", Math.round(mb));
    const { logSettingsChange } = await import("@/server/assistant/profile");
    await logSettingsChange([`max upload size ${Math.round(mb)} MB`], "user");
  }, false);
}
