// Fuzzy ranking for the launcher: subsequence match with bonuses for word starts and runs.

export type FuzzyHit = { score: number; idx: number[] };

/** Matches `q` in `text` as a subsequence; null when it doesn't. Higher score = better. */
export function fuzzy(text: string, q: string): FuzzyHit | null {
  const query = q.trim().toLowerCase();
  if (!query) return { score: 0, idx: [] };
  const t = text.toLowerCase();
  const direct = t.indexOf(query);
  if (direct >= 0) {
    const atWord = direct === 0 || /[\s\-_/›.(]/.test(t[direct - 1]);
    return { score: 1000 - direct + (direct === 0 ? 300 : atWord ? 200 : 0) + query.length * 10, idx: Array.from({ length: query.length }, (_, i) => direct + i) };
  }
  // Initials first: "nce" → New Calendar Event.
  const starts = [...t].map((_, i) => i).filter((i) => i === 0 || /[\s\-_/›.(]/.test(t[i - 1]));
  const letters = query.replace(/\s+/g, "");
  if (letters.length <= starts.length) {
    const hit: number[] = [];
    for (const i of starts) if (hit.length < letters.length && t[i] === letters[hit.length]) hit.push(i);
    if (hit.length === letters.length) return { score: 600 + letters.length * 20 - hit[0], idx: hit };
  }
  const idx: number[] = [];
  let score = 0;
  let j = 0;
  let prev = -2;
  for (let i = 0; i < t.length && j < query.length; i++) {
    if (query[j] === " ") {
      j++;
      i--;
      continue;
    }
    if (t[i] !== query[j]) continue;
    const atWord = i === 0 || /[\s\-_/›.(]/.test(t[i - 1]);
    score += 10 + (atWord ? 30 : 0) + (prev === i - 1 ? 20 : 0) - Math.min(i - prev, 10);
    idx.push(i);
    prev = i;
    j++;
  }
  return j === query.length ? { score, idx } : null;
}

/** Best score of a label and its keywords (keywords count a bit less and add no highlight). */
export function rank(label: string, q: string, keywords = ""): FuzzyHit | null {
  const own = fuzzy(label, q);
  const kw = keywords ? fuzzy(keywords, q) : null;
  if (own && (!kw || own.score >= kw.score * 0.8)) return own;
  return kw ? { score: kw.score * 0.8, idx: [] } : own;
}
