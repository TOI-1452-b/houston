// Sequence matcher and conflict checks for shortcuts (pure, tested in shortcuts.test.ts).
import { splitStep, type Step } from "./keys";

export type Binding = { id: string; keys: Step[] };
/** A user's changes: action id → keys, null = turned off. */
export type ShortcutOverrides = Record<string, Step[] | null>;

export type Resolution =
  | { kind: "match"; id: string }
  /** The keys so far start one or more shortcuts: wait for the next key. */
  | { kind: "prefix"; next: { id: string; rest: Step[] }[] }
  | { kind: "none" };

const startsWith = (keys: Step[], prefix: Step[]) => prefix.length <= keys.length && prefix.every((s, i) => keys[i] === s);
const stripShift = (step: Step) => {
  const { mods, key } = splitStep(step);
  return [...mods.filter((m) => m !== "shift"), key].join("+");
};

function resolveExact(bindings: Binding[], pressed: Step[]): Resolution {
  const hit = bindings.find((b) => b.keys.length === pressed.length && startsWith(b.keys, pressed));
  if (hit) return { kind: "match", id: hit.id };
  const next = bindings.filter((b) => b.keys.length > pressed.length && startsWith(b.keys, pressed)).map((b) => ({ id: b.id, rest: b.keys.slice(pressed.length) }));
  return next.length ? { kind: "prefix", next } : { kind: "none" };
}

/**
 * What the keys pressed so far mean. After the first step, a key pressed with Shift still held
 * also counts without it ("⇧M ⇧N" runs "⇧M N"), because people keep Shift down between steps.
 */
export function resolve(bindings: Binding[], pressed: Step[]): Resolution {
  if (!pressed.length) return { kind: "none" };
  const exact = resolveExact(bindings, pressed);
  if (exact.kind !== "none" || pressed.length < 2) return exact;
  const last = pressed[pressed.length - 1];
  const { mods } = splitStep(last);
  if (mods.length === 1 && mods[0] === "shift") return resolveExact(bindings, [...pressed.slice(0, -1), stripShift(last)]);
  return exact;
}

export type Conflict = { id: string; kind: "same" | "shadows" | "shadowed" };

/**
 * Shortcuts that clash with `keys`: the same keys, or one is the start of the other
 * ("⇧M" would run before "⇧M N" could ever be typed).
 */
export function findConflicts(keys: Step[], bindings: Binding[], selfId?: string): Conflict[] {
  const out: Conflict[] = [];
  for (const b of bindings) {
    if (b.id === selfId || !b.keys.length) continue;
    if (b.keys.length === keys.length && startsWith(b.keys, keys)) out.push({ id: b.id, kind: "same" });
    else if (startsWith(b.keys, keys)) out.push({ id: b.id, kind: "shadows" }); // keys is a prefix of b
    else if (startsWith(keys, b.keys)) out.push({ id: b.id, kind: "shadowed" }); // b is a prefix of keys
  }
  return out;
}

/** Combinations the browser or OS keeps for itself; a page never sees them reliably. */
const RESERVED = new Set(["mod+w", "mod+t", "mod+n", "mod+q", "mod+r", "mod+l", "mod+shift+t", "mod+shift+n", "mod+shift+w", "mod+tab", "alt+tab", "mod+h", "mod+m"]);
/** Keys the launcher, cheat sheet and settings keep (docs/shortcuts.md "fixed"). */
export const FIXED_KEYS: Record<string, Step[]> = {
  "core.launcher": ["mod+k"],
  "core.search": ["/"],
  "core.help": ["?"],
  "core.settings": ["mod+,"],
};

/** Why `keys` can't be used at all, or null. */
export function invalidReason(keys: Step[]): string | null {
  if (!keys.length) return "Press at least one key.";
  const first = splitStep(keys[0]);
  if (keys.length === 1 && first.mods.length === 0 && !/^f\d+$/.test(first.key))
    return "A single key without a modifier would fire while you read. Start with Shift, ⌥ or ⌘, or add a second key.";
  for (const s of keys) {
    if (RESERVED.has(s)) return "The browser keeps this combination for itself.";
    const { key } = splitStep(s);
    if (key === "esc" || key === "tab") return "Esc and Tab are kept for closing and moving focus.";
  }
  if (keys.length === 1 && first.mods.length === 1 && first.mods[0] === "shift" && first.key.length === 1 && !/[a-z0-9]/.test(first.key))
    return "This types a character. Add ⌘ or ⌥, or a second key.";
  for (const fixed of Object.values(FIXED_KEYS)) if (startsWith(keys, fixed) || startsWith(fixed, keys)) return "This is a fixed shortcut (⌘K, /, ?, ⌘,).";
  return null;
}

/** A page's own keys (not global, not changeable), for the cheat sheet and recording warnings. */
export type PageKey = { path: string; page: string; keys: Step[]; label: string };

/** Page keys that a global shortcut would take over on that page. */
export function pageKeyClashes(keys: Step[], pageKeys: PageKey[]): PageKey[] {
  const stripped = keys.map(stripShift);
  return pageKeys.filter(
    (p) =>
      startsWith(keys, p.keys) ||
      startsWith(p.keys, keys) ||
      // pages that ignore Shift (mail, calendar) would also see ⇧X as X
      (keys.length === 1 && p.keys.length === 1 && stripped[0] === p.keys[0] && splitStep(keys[0]).mods.length === 1),
  );
}

/** Effective bindings: defaults, then the user's overrides (null = turned off). */
export function effectiveBindings(defaults: { id: string; keys: Step[] | null }[], overrides: ShortcutOverrides): Binding[] {
  const out: Binding[] = [];
  for (const d of defaults) {
    const keys = d.id in overrides ? overrides[d.id] : d.keys;
    if (keys && keys.length) out.push({ id: d.id, keys });
  }
  return out;
}
