// Dedup keys for feed items (VITA-94). Pure functions, unit tested in dedup.test.ts.
// Order of precedence: guid, else normalized URL, else title hash. All three keys are
// stored so the same story arriving from another source (different guid, same link or
// same headline) is matched and linked instead of stored twice.
import { createHash } from "node:crypto";

const TRACKING_PARAMS = /^(utm_.*|ref|ref_src|fbclid|gclid|mc_cid|mc_eid|cmpid|ns_.*|at_.*|guccounter|soc_src|soc_trk|smid|xtor)$/i;

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

export function isHttpUrl(s: string | null | undefined): s is string {
  return !!s && /^https?:\/\//i.test(s.trim());
}

/** Lowercase host without www, no scheme, no hash, no tracking params, sorted query, no trailing slash. */
export function normalizeUrl(raw: string | null | undefined): string | null {
  if (!isHttpUrl(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const path = u.pathname.replace(/\/+$/, "").replace(/\/index\.html?$/i, "") || "";
  const query = params.length ? "?" + params.map(([k, v]) => `${k}=${v}`).join("&") : "";
  return `${host}${path}${query}`;
}

/** Lowercase, no accents, no punctuation, single spaces. */
export function normalizeTitle(raw: string | null | undefined): string {
  return (raw ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/&[a-z]+;/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Titles shorter than this are too generic ("Live updates") to merge stories on. */
const MIN_TITLE_KEY_LENGTH = 20;

export type DedupKeys = {
  /** Unique key stored in items.dedup_hash. */
  dedupHash: string;
  guidKey: string | null;
  urlKey: string | null;
  titleKey: string | null;
};

export function dedupKeys(entry: { guid?: string | null; url?: string | null; title: string }, sourceId: number): DedupKeys {
  const guid = entry.guid?.trim() || null;
  // URL-like guids are global; opaque guids ("12345") are only unique within their feed.
  const guidKey = guid ? (isHttpUrl(guid) ? `g:${normalizeUrl(guid)}` : `g:${sourceId}:${guid}`) : null;
  const urlKey = normalizeUrl(entry.url);
  const t = normalizeTitle(entry.title);
  const titleKey = t.length >= MIN_TITLE_KEY_LENGTH ? sha1(t) : null;
  const primary = guidKey ?? (urlKey ? `u:${urlKey}` : null) ?? `t:${titleKey ?? `${sourceId}:${t}`}`;
  return { dedupHash: sha1(primary), guidKey, urlKey, titleKey };
}

export type ExistingKeys = { id: number; dedupHash: string; urlKey: string | null; titleKey: string | null };

/** Finds an already stored item for these keys: same guid, else same URL, else same headline. */
export function findDuplicate(keys: DedupKeys, existing: ExistingKeys[]): ExistingKeys | undefined {
  return (
    existing.find((e) => e.dedupHash === keys.dedupHash) ??
    (keys.urlKey ? existing.find((e) => e.urlKey === keys.urlKey) : undefined) ??
    (keys.titleKey ? existing.find((e) => e.titleKey === keys.titleKey) : undefined)
  );
}

/** Retry backoff for a failing source: 2, 4, 8 … minutes, capped at 6 h. */
export function backoffMinutes(failureCount: number): number {
  const n = Math.max(1, failureCount);
  return Math.min(360, 2 * 2 ** (n - 1));
}
