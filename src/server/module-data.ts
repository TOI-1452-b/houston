import "server-only";
import { count } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { activity, books, items, mailAccounts, mailActivity, mailConversations, mailMessages, mailOutbox, mailThreads, milestones, projects, tasks } from "@/db/schema";
import type { ModuleId } from "@/lib/modules";

/**
 * "Delete module data" in Settings › Dashboard and modules (VITA-132). Removing a widget never
 * deletes data; this is the separate, explicit way. Modules whose tables land later add
 * an entry here (one line each). Settings, sources and rules are kept: only content goes.
 */
type ModuleData = { what: string; count: () => Promise<number>; remove: () => Promise<void> };

const rows = async (t: PgTable) => (await db.select({ n: count() }).from(t))[0].n;

export const MODULE_DATA: Partial<Record<ModuleId, ModuleData>> = {
  news: {
    what: "fetched news items and their scores (sources and rules stay)",
    count: () => rows(items),
    remove: async () => {
      await db.delete(items); // item_scores cascade
    },
  },
  projects: {
    what: "projects, milestones, tasks and activity",
    count: async () => (await rows(projects)) + (await rows(tasks)),
    remove: async () => {
      await db.transaction(async (tx) => {
        await tx.delete(tasks);
        await tx.delete(milestones);
        await tx.delete(activity);
        await tx.delete(projects);
      });
    },
  },
  mail: {
    what: "synced mail, threads, conversations, drafts and the mail log (mailboxes, boxes, contacts and VIPs stay; the next sync fetches mail again)",
    count: () => rows(mailMessages),
    remove: async () => {
      await db.transaction(async (tx) => {
        await tx.delete(mailOutbox);
        await tx.delete(mailActivity);
        await tx.delete(mailMessages); // box memberships and classifications cascade
        await tx.delete(mailThreads);
        await tx.delete(mailConversations);
        await tx.update(mailAccounts).set({ syncState: {} }); // start a fresh initial sync
      });
    },
  },
  reading: {
    what: "books, reading positions, sessions and highlights (PDF files in storage stay until cleaned up)",
    count: () => rows(books),
    remove: async () => {
      await db.delete(books); // positions, sessions, goals, highlights cascade
    },
  },
};

export async function moduleDataSummary() {
  const out: Partial<Record<ModuleId, { what: string; count: number }>> = {};
  for (const [id, d] of Object.entries(MODULE_DATA) as [ModuleId, ModuleData][]) {
    try {
      out[id] = { what: d.what, count: await d.count() };
    } catch {
      out[id] = { what: d.what, count: 0 };
    }
  }
  return out;
}

export async function deleteModuleData(id: ModuleId) {
  const d = MODULE_DATA[id];
  if (!d) throw new Error(`No deletable data for ${id}.`);
  await d.remove();
}
