// Rule weights (VITA-150). The UI is English, so decimals use a point ("1.6") whatever the
// browser locale is; a native number input would show "1,6" in a German browser.
export const UI_LOCALE = "en";
const weightFmt = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 1 });

export const formatWeight = (w: number) => weightFmt.format(w);

/** Parses "1.6" or "1,6"; clamps to 0.1–5 with one decimal. Returns null for anything else. */
export function parseWeight(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(5, Math.max(0.1, n)) * 10) / 10;
}
