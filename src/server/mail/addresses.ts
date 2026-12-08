// Pure address helpers (no DB) so they can be unit tested and used in rules.

export function normalizeAddress(a: string): string {
  return a.trim().toLowerCase().replace(/^<|>$/g, "");
}

export function domainOf(a: string): string {
  const i = a.lastIndexOf("@");
  return i < 0 ? "" : a.slice(i + 1).toLowerCase();
}

const NOREPLY_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|notifications?|notify|alerts?|mailer-daemon|postmaster|bounces?|automated|system|updates?|news(letter)?|info|support|hello|team|billing|invoice|receipts?)([+._-].*)?$/i;

/** no-reply / notification style senders (not a real person). */
export function isNoreplyAddress(a: string): boolean {
  const local = normalizeAddress(a).split("@")[0] ?? "";
  if (/^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?)/.test(local)) return true;
  return /^(notifications?|notify|alerts?|automated|updates?)([+._-].*)?$/.test(local) && NOREPLY_LOCAL.test(local);
}

/** Wildcard match: `no-reply@*`, `*@stripe.com`, `*invoice*`. Case-insensitive; comma list = any. */
export function wildcardMatch(value: string, patterns: string): boolean {
  const v = value.toLowerCase();
  return patterns
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .some((p) => {
      const re = new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$", "s");
      return re.test(v);
    });
}

const AVATAR_COLORS = ["#2E4A45", "#3A3550", "#4A3E2A", "#2A3A4A", "#3A3A37", "#4A2E35", "#35452E"];

export function avatarColorFor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function initials(name: string | null | undefined, address = ""): string {
  const src = (name || address.split("@")[0] || "?").replace(/[^\p{L}\p{N} ]/gu, " ").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] ?? "?").slice(0, 2).toUpperCase();
}

/** "Lena Weber" from `lena.weber@x.com` when no display name. */
export function displayName(name: string | null | undefined, address: string): string {
  if (name && name.trim() && !name.includes("@")) return name.trim().replace(/^["']|["']$/g, "");
  const local = address.split("@")[0] ?? address;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join(" ");
}
