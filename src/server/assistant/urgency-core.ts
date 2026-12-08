// Pure helpers for the urgency test (unit tested).
export type DraftRule = { name: string; matchTerms: string; weight: number; active: boolean };
export type Tiers = { urgent: number; important: number; normal: number };

export const IMPORTANT_MIN_CORE = 60;

export function tierCounts(scores: (number | null)[], threshold: number): Tiers {
  const t: Tiers = { urgent: 0, important: 0, normal: 0 };
  for (const s of scores) {
    if (s == null) continue;
    if (s >= threshold) t.urgent++;
    else if (s >= IMPORTANT_MIN_CORE) t.important++;
    else t.normal++;
  }
  return t;
}

export function termsOf(matchTerms: string): string[] {
  return matchTerms
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

export function countMatches(rule: DraftRule, rows: { title: string; summary: string | null }[]): number {
  if (!rule.active) return 0;
  const terms = termsOf(rule.matchTerms);
  if (!terms.length) return 0;
  return rows.filter((r) => {
    const hay = `${r.title} ${r.summary ?? ""}`.toLowerCase();
    return terms.some((t) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(hay));
  }).length;
}
