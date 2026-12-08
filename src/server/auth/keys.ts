// Shared logic for the setup wizard and Settings › Email & API keys.
import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/db";
import { activity } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import {
  getSmtpConfig,
  layoutMail,
  maskSecret,
  normalizeSmtp,
  saveSmtpConfig,
  sendMailWith,
  validateSmtp,
  type SmtpConfig,
  type SmtpProvider,
} from "./mail";

export type SmtpInput = {
  provider: SmtpProvider;
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  /** Empty = keep the stored secret. */
  password?: string;
  from?: string;
};

export type ActionResult<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

/** Sends a test email with the given config; saves it (verified) only when sending works. */
export async function testAndSaveSmtp(input: SmtpInput, to: string): Promise<ActionResult> {
  const base = normalizeSmtp(input);
  const stored = await getSmtpConfig();
  const password = input.password?.trim() || (stored && stored.provider === base.provider ? stored.password : "");
  const cfg: SmtpConfig = { ...base, password };
  const invalid = validateSmtp(cfg);
  if (invalid) return { ok: false, error: invalid };
  try {
    const m = layoutMail("Test email", ["Email delivery for your Command Center works."]);
    await sendMailWith(cfg, { to, subject: "Command Center test email", ...m });
  } catch (e) {
    const err = e as { message?: string; code?: string; errors?: { message?: string; code?: string }[] };
    const detail = err.message || err.errors?.[0]?.message || err.code || "connection failed";
    return { ok: false, error: `Sending failed: ${detail}${err.code && !detail.includes(err.code) ? ` (${err.code})` : ""}` };
  }
  await saveSmtpConfig({ ...base, password: input.password?.trim() || undefined }, true);
  return { ok: true };
}

export async function testAnthropicKey(key: string): Promise<ActionResult> {
  try {
    const client = new Anthropic({ apiKey: key, timeout: 15_000, maxRetries: 0 });
    await client.models.list({ limit: 1 });
    return { ok: true };
  } catch (e) {
    const status = (e as { status?: number }).status;
    return { ok: false, error: status === 401 ? "The key was rejected." : `Test failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Tests (if given) and stores the Anthropic key. Empty key = keep the stored one and just re-test. */
export async function saveAnthropicKey(key: string): Promise<ActionResult> {
  const k = key.trim() || (await getSetting<string>("anthropic.apiKey", ""));
  if (!k) return { ok: false, error: "Enter an API key." };
  const r = await testAnthropicKey(k);
  if (!r.ok) return r;
  if (key.trim()) await setSetting("anthropic.apiKey", k);
  await setSetting("anthropic.verifiedAt", new Date().toISOString());
  return { ok: true };
}

export async function anthropicStatus() {
  const k = await getSetting<string>("anthropic.apiKey", "");
  const verifiedAt = await getSetting<string | null>("anthropic.verifiedAt", null);
  return { mask: maskSecret(k), verified: !!k && !!verifiedAt };
}

/** One activity line per save, never with secret values (VITA-113). */
export async function logSettingsChange(what: string[]) {
  if (what.length === 0) return;
  await db.insert(activity).values({ text: `Settings changed: ${what.join(", ")}`, actor: "user" });
}
