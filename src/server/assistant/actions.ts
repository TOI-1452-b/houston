"use server";
// Server actions for the Voice and MCP settings sections (News settings: src/server/news/settings-actions.ts).
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import { rotateToken, desktopConfig, claudeCodeCommand } from "./mcp";
import { updateBriefingSettings, type BriefingSettings } from "./briefing";

type Res<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

/** Rotates the MCP token; the old one stops at once. Returns the new token and ready-made configs (shown once). */
export async function rotateTokenAction(): Promise<Res<{ token: string; desktop: string; claudeCode: string }>> {
  await assertOwnerOrDevBypass();
  const token = await rotateToken();
  const { logSettingsChange } = await import("./profile");
  await logSettingsChange(["MCP token rotated"], "user");
  revalidatePath("/", "layout"); // the settings modal can be open over any page
  return { ok: true, data: { token, desktop: desktopConfig(token), claudeCode: claudeCodeCommand(token) } };
}

export async function saveBriefingSettingsAction(s: Partial<BriefingSettings>): Promise<Res<BriefingSettings>> {
  await assertOwnerOrDevBypass();
  const next = await updateBriefingSettings(s, "user");
  revalidatePath("/", "layout"); // the settings modal can be open over any page
  return { ok: true, data: next };
}

export async function saveOpenAIKeyAction(key: string): Promise<Res> {
  await assertOwnerOrDevBypass();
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
