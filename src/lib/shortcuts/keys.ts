// Keyboard shortcut notation (docs/shortcuts.md).
// A shortcut is a sequence of steps separated by spaces: "shift+m n". A step is modifiers + one key,
// modifiers always in the order mod, ctrl, alt, shift. `mod` is ⌘ on Apple platforms and Ctrl
// elsewhere; `ctrl` only appears on Apple platforms (the Control key next to ⌘).

export type Step = string;

const MOD_ORDER = ["mod", "ctrl", "alt", "shift"] as const;
type Mod = (typeof MOD_ORDER)[number];

/** Named keys, from KeyboardEvent.key to our name. */
const NAMED: Record<string, string> = {
  " ": "space",
  Spacebar: "space",
  Enter: "enter",
  Escape: "esc",
  Esc: "esc",
  Backspace: "backspace",
  Delete: "delete",
  Tab: "tab",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
};
const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt", "AltGraph", "CapsLock", "Fn", "OS", "Hyper", "Super"]);

export function isApple(): boolean {
  if (typeof navigator === "undefined") return true;
  const p = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "";
  return /mac|iphone|ipad|ipod/i.test(p);
}

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & { isComposing?: boolean };

/**
 * The step a keydown stands for, or null for bare modifiers, IME composition and dead keys.
 * Letters and digits keep Shift (⇧M ≠ M). Printed punctuation drops it, because Shift is how the
 * character is typed on that layout ("?" is ⇧/ on US and ⇧ß on German keyboards, both are "?").
 */
export function eventToStep(e: KeyLike, apple = isApple()): Step | null {
  if (e.isComposing || MODIFIER_KEYS.has(e.key) || e.key === "Dead" || e.key === "Unidentified" || e.key === "Process") return null;
  const mods = new Set<Mod>();
  if (apple ? e.metaKey : e.ctrlKey) mods.add("mod");
  if (apple && e.ctrlKey) mods.add("ctrl");
  if (!apple && e.metaKey) return null; // the Windows key belongs to the OS
  if (e.altKey) mods.add("alt");

  let key: string;
  let keepShift = true;
  const chorded = e.altKey || e.ctrlKey || e.metaKey;
  if (/^[a-z]$/i.test(e.key)) key = e.key.toLowerCase();
  else if (chorded && /^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase(); // ⌥M prints "µ" on a Mac
  else if (/^[0-9]$/.test(e.key)) key = e.key;
  else if (chorded && /^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (NAMED[e.key]) key = NAMED[e.key];
  else if (e.key.length === 1) {
    key = e.key;
    keepShift = false;
  } else if (/^F\d{1,2}$/.test(e.key)) key = e.key.toLowerCase();
  else return null;
  if (e.shiftKey && keepShift) mods.add("shift");
  return [...MOD_ORDER.filter((m) => mods.has(m)), key].join("+");
}

/** Splits "mod+shift+k" into modifiers and key. The key may itself be "+" ("shift++" never occurs: "+" drops shift). */
export function splitStep(step: Step): { mods: Mod[]; key: string } {
  const parts = step.split("+");
  // A trailing empty part means the key is "+" ("mod++" → ["mod", "", ""]).
  if (step.endsWith("++") || step === "+") return { mods: parts.filter((p): p is Mod => (MOD_ORDER as readonly string[]).includes(p)), key: "+" };
  const key = parts.pop() ?? "";
  return { mods: parts.filter((p): p is Mod => (MOD_ORDER as readonly string[]).includes(p)), key };
}

/** Canonical form of one step: known modifiers in order, lowercase key. Null if it isn't valid. */
export function normalizeStep(step: string): Step | null {
  const s = step.trim();
  if (!s) return null;
  const { mods, key } = splitStep(s.toLowerCase());
  if (!key) return null;
  const set = new Set(mods);
  return [...MOD_ORDER.filter((m) => set.has(m)), key].join("+");
}

/** "shift+M  n" → ["shift+m", "n"]; null when empty, invalid or longer than three steps. */
export function parseShortcut(s: string | null | undefined): Step[] | null {
  if (!s) return null;
  const steps = s.trim().split(/\s+/).map(normalizeStep);
  if (!steps.length || steps.length > 3 || steps.some((x) => !x)) return null;
  return steps as Step[];
}

export const shortcutString = (steps: Step[]) => steps.join(" ");

const APPLE_MODS: Record<Mod, string> = { mod: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧" };
const OTHER_MODS: Record<Mod, string> = { mod: "Ctrl", ctrl: "Ctrl", alt: "Alt", shift: "Shift" };
const KEY_LABELS: Record<string, string> = {
  space: "Space",
  enter: "↵",
  esc: "Esc",
  backspace: "⌫",
  delete: "Del",
  tab: "Tab",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  home: "Home",
  end: "End",
  pageup: "PgUp",
  pagedown: "PgDn",
};

/** Key caps of one step: ["⇧", "M"]. */
export function stepCaps(step: Step, apple = isApple()): string[] {
  const { mods, key } = splitStep(step);
  const label = KEY_LABELS[key] ?? (/^f\d+$/.test(key) ? key.toUpperCase() : key.length === 1 ? key.toUpperCase() : key);
  return [...mods.map((m) => (apple ? APPLE_MODS : OTHER_MODS)[m]), label];
}

/** Words for screen readers and titles: "Shift M, then N". */
export function shortcutLabel(steps: Step[], apple = isApple()): string {
  const word: Record<Mod, string> = { mod: apple ? "Command" : "Control", ctrl: "Control", alt: apple ? "Option" : "Alt", shift: "Shift" };
  return steps
    .map((s) => {
      const { mods } = splitStep(s);
      const caps = stepCaps(s, apple);
      return [...mods.map((m) => word[m]), caps[caps.length - 1]].join(" ");
    })
    .join(", then ");
}

/** aria-keyshortcuts value for single-step shortcuts ("Shift+M N" is not expressible, so only the first step). */
export function ariaKeys(steps: Step[], apple = isApple()): string {
  return steps
    .map((s) => {
      const { mods, key } = splitStep(s);
      const m = mods.map((x) => (x === "mod" ? (apple ? "Meta" : "Control") : x === "ctrl" ? "Control" : x === "alt" ? "Alt" : "Shift"));
      return [...m, key.length === 1 ? key.toUpperCase() : key].join("+");
    })
    .join(" ");
}

/** A step with no modifier except Shift: these never fire while typing. */
export const isPlainStep = (step: Step) => splitStep(step).mods.every((m) => m === "shift");
