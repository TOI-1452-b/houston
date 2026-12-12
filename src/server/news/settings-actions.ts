"use server";
// Server actions for Settings › News (rules, AI scoring, sources). Same services as the MCP tools.
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import {
  addSource,
  deleteSource,
  saveRuleSet,
  updateSource,
  type Category,
  type RuleInput,
  type UrgencySettings,
} from "./config";
import { testUrgencySettings, type TestResult } from "./scoring";
import type { Rule } from "./scoring-core";

type Res<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<Res<T>> {
  try {
    const data = await fn();
    revalidatePath("/", "layout"); // the settings modal can be open over any page
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type DraftRule = RuleInput & { id?: number; deleted?: boolean };

export async function saveNewsRulesAction(input: { settings: Partial<UrgencySettings>; rules: DraftRule[] }) {
  await assertOwnerOrDevBypass();
  return run(() => saveRuleSet(input.settings, input.rules, "user"));
}

/** Preview on the last 24 h with unsaved settings. allowModel=false never calls the model. */
export async function previewNewsRulesAction(
  draft: { settings: Partial<UrgencySettings>; rules: DraftRule[] },
  allowModel: boolean,
): Promise<Res<TestResult>> {
  await assertOwnerOrDevBypass();
  const rules: Rule[] = draft.rules
    .filter((r) => !r.deleted)
    .map((r, i) => ({
      id: r.id ?? -(i + 1),
      name: r.name.trim(),
      matchTerms: Array.isArray(r.matchTerms) ? r.matchTerms.join(", ") : r.matchTerms,
      weight: r.weight ?? 1,
      active: r.active ?? true,
      kind: r.kind ?? "boost",
      scopeCategory: r.scopeCategory ?? null,
      scopeSourceId: r.scopeSourceId ?? null,
    }));
  try {
    return { ok: true, data: await testUrgencySettings({ ...draft.settings, rules }, 24, { allowModel }) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function addSourceAction(input: { url: string; category: Category; intervalMinutes: number }) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await addSource({ url: input.url, category: input.category, fetchIntervalMinutes: input.intervalMinutes }, "user");
  });
}

export async function setSourceActiveAction(id: number, active: boolean) {
  await assertOwnerOrDevBypass();
  return run(async () => void (await updateSource(id, { active }, "user")));
}

export async function deleteSourceAction(id: number) {
  await assertOwnerOrDevBypass();
  return run(async () => void (await deleteSource(id, "user")));
}
