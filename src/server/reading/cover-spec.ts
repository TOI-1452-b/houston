// Pure helpers for generated covers (no Node deps, also used by client components).
import type { CoverSpec } from "@/db/schema/reading";

export const GROUNDS = ["#2E4A45", "#3A2E4A", "#4A3A2E", "#2E3A4A", "#4A2E35", "#3D4A2E", "#2A2A28", "#45392A", "#2B3F4F", "#4F2B2B"];
export const ACCENTS = ["#F08A6E", "#8DB8A9", "#EDEBE6", "#E8B9A8", "#C9C6BE"];
export const SHAPES: CoverSpec["shape"][] = ["ring", "circle", "bar", "square", "arc", "dot"];

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Deterministic cover from title + author (+ an optional variant for "regenerate"). */
export function autoCoverSpec(title: string, author: string | null, variant = 0): CoverSpec {
  const h = fnv(`${title}|${author ?? ""}|${variant}`);
  return {
    bg: GROUNDS[h % GROUNDS.length],
    accent: ACCENTS[(h >>> 8) % ACCENTS.length],
    shape: SHAPES[(h >>> 16) % SHAPES.length],
    by: "auto",
  };
}
