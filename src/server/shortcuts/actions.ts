"use server";
// Server actions for custom shortcuts (launcher "Change shortcut", Settings › Shortcuts) and the
// launcher's pick steps ("New task in project…").
import { revalidatePath } from "next/cache";
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { getActiveModules } from "@/server/dashboard";
import { listProjects } from "@/server/projects/service";
import { getOverrides, resetShortcut, setShortcut, type ShortcutOverrides } from "./service";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    await assertOwnerOrDevBypass();
    const data = await fn();
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Saves and returns the new overrides, so every open view can update at once. */
async function saved(fn: () => Promise<unknown>): Promise<Result<ShortcutOverrides>> {
  return run(async () => {
    await fn();
    revalidatePath("/", "layout");
    return getOverrides();
  });
}

export async function saveShortcutAction(actionId: string, keys: string | null, takeOver = false) {
  await assertOwnerOrDevBypass();
  return saved(() => setShortcut(actionId, keys, { takeOver }));
}

export async function resetShortcutAction(actionId?: string) {
  await assertOwnerOrDevBypass();
  return saved(() => resetShortcut(actionId));
}

export type PickOption = { id: string; label: string; hint?: string };

/** Options for a launcher pick step. */
export async function pickOptionsAction(source: "project"): Promise<Result<PickOption[]>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    if (source !== "project" || !(await getActiveModules()).has("projects")) return [];
    const projects = await listProjects();
    return projects.map((p) => ({
      id: String(p.id),
      label: p.name,
      hint: [p.statusLabel, p.openTasks ? `${p.openTasks} open ${p.openTasks === 1 ? "task" : "tasks"}` : null].filter(Boolean).join(", "),
    }));
  });
}
