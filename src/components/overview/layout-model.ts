// Pure dashboard layout model (VITA-132). Shared by the overview UI, server actions and MCP tools.
// No server or React imports here so it can run in the browser and in tests.

// The layout math lives in ./grid (free x/y/w/h grid, VITA-132 edit mode); re-exported here.
export * from "./grid";
export type { GridItem as LayoutEntry } from "./grid";

/**
 * Widgets that no longer exist. Stored layouts still holding them are cleaned up on the next
 * overview load (`pruneRetiredWidgets` in src/server/dashboard.ts). "assistant" only showed MCP
 * call counts and linked to settings; that list lives in Settings › Claude and MCP now.
 */
export const RETIRED_WIDGETS = ["assistant"];

const WORDS = ["Nothing", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
/** "Three things need you." for the overview headline. */
export function urgentLine(n: number) {
  if (n <= 0) return "Nothing needs you right now.";
  const w = WORDS[n] ?? String(n);
  return n === 1 ? `${w} thing needs you.` : `${w} things need you.`;
}

/** One thing that needs the user, as shown on its tile's badge (VITA-141). */
export type AttentionItem = { key: string; n: number; one: string; many: string; href: string };

/** The non-zero items as phrases ("2 urgent news items"), in the given order. */
export function attentionPhrases(items: AttentionItem[]): { key: string; text: string; href: string }[] {
  return items
    .filter((i) => i.n > 0)
    .map((i) => ({ key: i.key, href: i.href, text: `${i.n} ${i.n === 1 ? i.one : i.many}` }));
}

/** "needs you." for exactly one single thing, otherwise "need you." */
export function attentionVerb(items: AttentionItem[]): string {
  const on = items.filter((i) => i.n > 0);
  return on.length === 1 && on[0].n === 1 ? "needs you." : "need you.";
}

/** Joins with commas and a final "and": ["a", "b", "c"] -> separators ["", ", ", " and "]. */
export function listSeparator(index: number, count: number): string {
  if (index === 0) return "";
  return index === count - 1 ? " and " : ", ";
}

/** The headline as plain text (for aria and tests). */
export function attentionSentence(items: AttentionItem[]): string {
  const p = attentionPhrases(items);
  if (!p.length) return "Nothing needs you right now.";
  return `${p.map((x, i) => listSeparator(i, p.length) + x.text).join("")} ${attentionVerb(items)}`;
}
