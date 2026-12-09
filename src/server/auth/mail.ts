// Email delivery (VITA-114 step 2, VITA-113 "Email & API keys"). Plain SMTP via Nodemailer with
// presets for Resend and Gmail. Config lives in `settings` (secrets encrypted via setSetting).
import nodemailer from "nodemailer";
import { getSetting, hasSetting, setSetting } from "@/lib/settings";

export type SmtpProvider = "resend" | "gmail" | "custom";

export type SmtpConfig = {
  provider: SmtpProvider;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
};

/** What the browser may see: everything except the secret, which is masked to its last 4 characters. */
export type SmtpPublic = Omit<SmtpConfig, "password"> & { passwordMask: string | null; verifiedAt: string | null };

export const SMTP_PRESETS: Record<Exclude<SmtpProvider, "custom">, { host: string; port: number; secure: boolean; user?: string }> = {
  // Port 587 + STARTTLS (required, see transport()): many home and office networks block outgoing 465.
  resend: { host: "smtp.resend.com", port: 587, secure: false, user: "resend" },
  gmail: { host: "smtp.gmail.com", port: 587, secure: false },
};

export function maskSecret(v: string | null | undefined): string | null {
  if (!v) return null;
  const tail = v.slice(-4);
  const head = v.startsWith("re_") ? "re_" : v.startsWith("sk-ant-") ? "sk-ant-" : "";
  return `${head}${"•".repeat(12)}${tail}`;
}

/** Fills preset fields so the stored config is always complete. */
export function normalizeSmtp(input: Partial<SmtpConfig> & { provider: SmtpProvider }): Omit<SmtpConfig, "password"> {
  const from = (input.from ?? "").trim();
  if (input.provider === "resend") {
    const p = SMTP_PRESETS.resend;
    return { provider: "resend", host: p.host, port: p.port, secure: p.secure, user: p.user!, from };
  }
  if (input.provider === "gmail") {
    const p = SMTP_PRESETS.gmail;
    const user = (input.user ?? "").trim();
    return { provider: "gmail", host: p.host, port: p.port, secure: p.secure, user, from: from || user };
  }
  return {
    provider: "custom",
    host: (input.host ?? "").trim(),
    port: Number(input.port) || 587,
    secure: !!input.secure,
    user: (input.user ?? "").trim(),
    from,
  };
}

export async function getSmtpConfig(): Promise<SmtpConfig | null> {
  if (!(await hasSetting("smtp.provider"))) return null;
  const [provider, host, port, secure, user, from, password] = await Promise.all([
    getSetting<SmtpProvider>("smtp.provider"),
    getSetting<string>("smtp.host", ""),
    getSetting<number>("smtp.port", 465),
    getSetting<boolean>("smtp.secure", true),
    getSetting<string>("smtp.user", ""),
    getSetting<string>("smtp.from", ""),
    getSetting<string>("smtp.password", ""),
  ]);
  // Presets always use the current preset server, so configs saved with the old port 465 move along.
  if (provider === "resend" || provider === "gmail") {
    const p = SMTP_PRESETS[provider];
    return { provider, host: p.host, port: p.port, secure: p.secure, user, from, password };
  }
  return { provider, host, port, secure, user, from, password };
}

export async function getSmtpPublic(): Promise<SmtpPublic | null> {
  const c = await getSmtpConfig();
  if (!c) return null;
  const verifiedAt = await getSetting<string | null>("smtp.verifiedAt", null);
  const { password, ...rest } = c;
  return { ...rest, passwordMask: maskSecret(password), verifiedAt };
}

/** Saves the config. An empty password keeps the stored one (masked fields are write-only). */
export async function saveSmtpConfig(c: Omit<SmtpConfig, "password"> & { password?: string }, verified: boolean) {
  await Promise.all([
    setSetting("smtp.provider", c.provider),
    setSetting("smtp.host", c.host),
    setSetting("smtp.port", c.port),
    setSetting("smtp.secure", c.secure),
    setSetting("smtp.user", c.user),
    setSetting("smtp.from", c.from),
    c.password ? setSetting("smtp.password", c.password) : Promise.resolve(),
  ]);
  await setSetting("smtp.verifiedAt", verified ? new Date().toISOString() : null);
}

export function validateSmtp(c: SmtpConfig): string | null {
  if (!c.host) return "SMTP host is missing.";
  if (!c.port || c.port < 1 || c.port > 65535) return "SMTP port is invalid.";
  if (!c.password) return c.provider === "resend" ? "Resend API key is missing." : "Password is missing.";
  if (c.provider !== "resend" && !c.user) return "User is missing.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.from.replace(/^.*<(.+)>$/, "$1"))) return "Sender address is invalid.";
  return null;
}

function transport(c: SmtpConfig) {
  return nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.secure,
    // Presets run on 587: refuse to send credentials if the server doesn't upgrade to TLS.
    requireTLS: !c.secure && c.provider !== "custom",
    auth: { user: c.user, pass: c.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
  });
}

export type Mail = { to: string; subject: string; text: string; html?: string };

export async function sendMailWith(c: SmtpConfig, mail: Mail) {
  const from = c.from.includes("<") ? c.from : `Command Center <${c.from}>`;
  await transport(c).sendMail({ from, ...mail });
}

/** Sends with the stored config. Throws when email delivery isn't configured. */
export async function sendMail(mail: Mail) {
  const c = await getSmtpConfig();
  if (!c) throw new Error("Email delivery is not configured. Open Settings › Email & API keys.");
  await sendMailWith(c, mail);
}

/* ---------- Templates ---------- */

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export function layoutMail(title: string, paragraphs: string[], cta?: { label: string; url: string }, code?: string) {
  const html = `<!doctype html><html><body style="margin:0;background:#0F0F0E;font-family:Inter,Helvetica,Arial,sans-serif;color:#EDEBE6">
<div style="max-width:520px;margin:0 auto;padding:40px 24px">
<div style="background:#171716;border:1px solid #262624;border-radius:24px;padding:28px">
<div style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#9B9890;font-family:'JetBrains Mono',Menlo,monospace;margin-bottom:12px">Command Center</div>
<h1 style="font-weight:400;font-size:24px;margin:0 0 16px">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="font-size:14px;line-height:1.6;color:#C9C6BE;margin:0 0 12px">${esc(p)}</p>`).join("")}
${cta ? `<p style="margin:20px 0"><a href="${esc(cta.url)}" style="display:inline-block;background:#EDEBE6;color:#0F0F0E;border-radius:999px;padding:10px 18px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;text-decoration:none;font-family:'JetBrains Mono',Menlo,monospace">${esc(cta.label)}</a></p>` : ""}
${code ? `<p style="font-size:13px;color:#9B9890;margin:16px 0 6px">Or enter this code:</p><p style="font-family:'JetBrains Mono',Menlo,monospace;font-size:28px;letter-spacing:.3em;margin:0">${esc(code)}</p>` : ""}
</div></div></body></html>`;
  const text = [title, "", ...paragraphs, ...(cta ? ["", `${cta.label}: ${cta.url}`] : []), ...(code ? ["", `Code: ${code}`] : [])].join("\n");
  return { html, text };
}
