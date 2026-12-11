// Shared logic for the setup wizard and Settings › Email and API keys.
import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/db";
import { activity } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import {
  explainSmtpError,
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
  // A custom relay without a user sends without login; the stored secret only counts with a user.
  const keepStored = !!stored && stored.provider === base.provider && (base.provider !== "custom" || !!base.user);
  const password = input.password?.trim() || (keepStored ? stored.password : "");
  const cfg: SmtpConfig = { ...base, password };
  const invalid = validateSmtp(cfg);
  if (invalid) return { ok: false, error: invalid };
  try {
    const m = layoutMail("Test email", ["Email delivery for your Command Center works."]);
    await sendMailWith(cfg, { to, subject: "Command Center test email", ...m });
  } catch (e) {
    return { ok: false, error: explainSmtpError(e, cfg) };
  }
  const relay = base.provider === "custom" && !base.user;
  await saveSmtpConfig({ ...base, password: relay ? "" : input.password?.trim() || undefined }, true);
  return { ok: true };
}

export async function testAnthropicKey(key: string): Promise<ActionResult> {
  try {
    const client = new Anthropic({ apiKey: key, timeout: 15_000, maxRetries: 0 });
    await client.models.list({ limit: 1 });
    return { ok: true };
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 401)
      return { ok: false, error: "Anthropic rejected this key. Copy it again from console.anthropic.com › API keys." };
    if (status === 403)
      return { ok: false, error: "This key has no access to the API. Check its workspace in console.anthropic.com." };
    return {
      ok: false,
      error: `The key couldn't be tested. Check the connection and try again.\nServer said: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

/** Tests (if given) and stores the Anthropic key. Empty key = keep the stored one and just re-test. */
export async function saveAnthropicKey(key: string): Promise<ActionResult> {
  const k = key.trim() || (await getSetting<string>("anthropic.apiKey", ""));
  if (!k) return { ok: false, error: "Paste your Anthropic API key." };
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
