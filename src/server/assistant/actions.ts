"use server";
// Server actions for the Assistant page and the Voice / MCP settings sections.
import { revalidatePath } from "next/cache";
import * as urgency from "./urgency";
import * as src from "./sources";
import { rotateToken, desktopConfig, claudeCodeCommand } from "./mcp";
import { updateBriefingSettings, type BriefingSettings } from "./briefing";
import type { DraftRule } from "./urgency-core";

type Res<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };
const done = <T,>(r: { data?: T; error?: string }): Res<T> => {
  if (r.error) return { ok: false, error: r.error };
  revalidatePath("/", "layout"); // News & urgency settings live in the settings modal
  return { ok: true, data: r.data };
};

export async function saveUrgencyAction(input: {
  settings: Partial<urgency.UrgencySettings>;
  rules: (DraftRule & { id?: number; deleted?: boolean })[];
}): Promise<Res> {
  const s = await urgency.saveUrgencySettings(input.settings, "user");
  if (s.error) return { ok: false, error: s.error };
  for (const r of input.rules) {
    const res = r.deleted
      ? r.id
        ? await urgency.deleteRule(r.id)
        : { data: null, error: undefined }
      : r.id
        ? await urgency.updateRule(r.id, { name: r.name, matchTerms: r.matchTerms, weight: r.weight, active: r.active })
        : await urgency.addRule(r);
    if (res.error) return { ok: false, error: `${r.name || "New rule"}: ${res.error}` };
  }
  return done({ data: null });
}

export async function testUrgencyAction(draft: { threshold: number; rules: DraftRule[] }) {
  return urgency.testOnLast24h(draft);
}

export async function addSourceAction(input: { url: string; category: string; intervalMinutes: number; name?: string }) {
  return done(await src.addSource(input));
}
export async function setSourceActiveAction(id: number, active: boolean) {
  return done(await src.setSourceActive(id, active));
}
export async function deleteSourceAction(id: number) {
  return done(await src.deleteSource(id));
}

/** Rotates the MCP token; the old one stops at once. Returns the new token and ready-made configs (shown once). */
export async function rotateTokenAction(): Promise<Res<{ token: string; desktop: string; claudeCode: string }>> {
  const token = await rotateToken();
  const { logSettingsChange } = await import("./profile");
  await logSettingsChange(["MCP token rotated"], "user");
  revalidatePath("/", "layout"); // News & urgency settings live in the settings modal
  revalidatePath("/", "layout"); // the settings modal can be open over any page
  return { ok: true, data: { token, desktop: desktopConfig(token), claudeCode: claudeCodeCommand(token) } };
}

export async function saveBriefingSettingsAction(s: Partial<BriefingSettings>): Promise<Res<BriefingSettings>> {
  const next = await updateBriefingSettings(s, "user");
  revalidatePath("/", "layout"); // the settings modal can be open over any page
  return { ok: true, data: next };
}

export async function saveOpenAIKeyAction(key: string): Promise<Res> {
  const { setSetting } = await import("@/lib/settings");
  const { db } = await import("@/db");
  const { settings } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { logSettingsChange } = await import("./profile");
  const k = key.trim();
  if (!k) await db.delete(settings).where(eq(settings.key, "openai.apiKey"));
  else if (!k.startsWith("sk-") || k.length < 20) return { ok: false, error: "That doesn't look like an OpenAI API key (starts with sk-)." };
  else await setSetting("openai.apiKey", k);
  await logSettingsChange([k ? "OpenAI key" : "OpenAI key removed"], "user");
  revalidatePath("/", "layout"); // the settings modal can be open over any page
  return { ok: true };
}
