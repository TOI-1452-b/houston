import { describe, expect, it } from "vitest";
import { eventToStep, parseShortcut, shortcutLabel, stepCaps } from "./keys";
import { effectiveBindings, findConflicts, invalidReason, pageKeyClashes, resolve, type Binding } from "./match";
import { fuzzy, rank } from "./fuzzy";
import { PAGE_KEYS, SHORTCUT_ACTIONS } from "./registry";

const ev = (key: string, o: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
  key,
  code: o.code ?? "",
  metaKey: !!o.metaKey,
  ctrlKey: !!o.ctrlKey,
  altKey: !!o.altKey,
  shiftKey: !!o.shiftKey,
});

describe("eventToStep", () => {
  it("keeps shift on letters, lowercases them", () => {
    expect(eventToStep(ev("M", { shiftKey: true, code: "KeyM" }), true)).toBe("shift+m");
    expect(eventToStep(ev("n", { code: "KeyN" }), true)).toBe("n");
  });
  it("maps ⌘ to mod on Apple and Ctrl to mod elsewhere", () => {
    expect(eventToStep(ev("k", { metaKey: true }), true)).toBe("mod+k");
    expect(eventToStep(ev("k", { ctrlKey: true }), false)).toBe("mod+k");
    expect(eventToStep(ev("k", { ctrlKey: true }), true)).toBe("ctrl+k");
  });
  it("reads the physical key when ⌥ changes the character", () => {
    expect(eventToStep(ev("µ", { altKey: true, code: "KeyM" }), true)).toBe("alt+m");
  });
  it("drops shift from printed punctuation (layout independent ?)", () => {
    expect(eventToStep(ev("?", { shiftKey: true, code: "Slash" }), true)).toBe("?");
    expect(eventToStep(ev("?", { shiftKey: true, code: "Minus" }), true)).toBe("?");
    expect(eventToStep(ev(","), true)).toBe(",");
  });
  it("ignores bare modifiers and dead keys", () => {
    expect(eventToStep(ev("Shift", { shiftKey: true }), true)).toBeNull();
    expect(eventToStep(ev("Dead"), true)).toBeNull();
    expect(eventToStep({ ...ev("a"), isComposing: true }, true)).toBeNull();
  });
  it("names special keys", () => {
    expect(eventToStep(ev("ArrowDown"), true)).toBe("down");
    expect(eventToStep(ev("Enter", { metaKey: true }), true)).toBe("mod+enter");
  });
});

describe("parse and format", () => {
  it("normalizes modifier order and case", () => {
    expect(parseShortcut("Shift+Mod+K  n")).toEqual(["mod+shift+k", "n"]);
    expect(parseShortcut("")).toBeNull();
    expect(parseShortcut("a b c d")).toBeNull();
  });
  it("formats key caps per platform", () => {
    expect(stepCaps("mod+shift+k", true)).toEqual(["⌘", "⇧", "K"]);
    expect(stepCaps("mod+k", false)).toEqual(["Ctrl", "K"]);
    expect(stepCaps("mod+,", true)).toEqual(["⌘", ","]);
    expect(shortcutLabel(["shift+m", "n"], true)).toBe("Shift M, then N");
  });
});

describe("resolve", () => {
  const b: Binding[] = [
    { id: "mail.compose", keys: ["shift+m", "n"] },
    { id: "nav.mail", keys: ["shift+m", "g"] },
    { id: "launcher", keys: ["mod+k"] },
  ];
  it("matches single and multi step shortcuts", () => {
    expect(resolve(b, ["mod+k"])).toEqual({ kind: "match", id: "launcher" });
    expect(resolve(b, ["shift+m", "n"])).toEqual({ kind: "match", id: "mail.compose" });
  });
  it("reports a prefix with the keys that can follow", () => {
    const r = resolve(b, ["shift+m"]);
    expect(r.kind).toBe("prefix");
    if (r.kind === "prefix") expect(r.next.map((n) => n.rest[0]).sort()).toEqual(["g", "n"]);
  });
  it("accepts the second key with shift still held", () => {
    expect(resolve(b, ["shift+m", "shift+n"])).toEqual({ kind: "match", id: "mail.compose" });
  });
  it("does not strip other modifiers", () => {
    expect(resolve(b, ["shift+m", "alt+n"])).toEqual({ kind: "none" });
    expect(resolve(b, ["shift+x"])).toEqual({ kind: "none" });
    expect(resolve(b, [])).toEqual({ kind: "none" });
  });
});

describe("conflicts", () => {
  const b: Binding[] = [
    { id: "a", keys: ["shift+m", "n"] },
    { id: "b", keys: ["shift+p"] },
  ];
  it("finds equal shortcuts", () => {
    expect(findConflicts(["shift+m", "n"], b)).toEqual([{ id: "a", kind: "same" }]);
  });
  it("finds prefixes both ways", () => {
    expect(findConflicts(["shift+m"], b)).toEqual([{ id: "a", kind: "shadows" }]);
    expect(findConflicts(["shift+p", "x"], b)).toEqual([{ id: "b", kind: "shadowed" }]);
  });
  it("ignores itself", () => {
    expect(findConflicts(["shift+m", "n"], b, "a")).toEqual([]);
  });
  it("has no conflicts between the defaults", () => {
    const defaults = SHORTCUT_ACTIONS.filter((a) => a.defaultKeys).map((a) => ({ id: a.id, keys: a.defaultKeys! }));
    for (const d of defaults) expect(findConflicts(d.keys, defaults, d.id), d.id).toEqual([]);
  });
  it("has unique action ids", () => {
    const ids = SHORTCUT_ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("invalidReason", () => {
  it("rejects bare single keys, reserved and fixed combinations", () => {
    expect(invalidReason(["n"])).toMatch(/single key/);
    expect(invalidReason(["mod+w"])).toMatch(/browser/);
    expect(invalidReason(["mod+k"])).toMatch(/fixed/);
    expect(invalidReason(["shift+/"])).not.toBeNull();
    expect(invalidReason([])).not.toBeNull();
  });
  it("accepts leaders, sequences and modifier combos", () => {
    expect(invalidReason(["shift+m", "n"])).toBeNull();
    expect(invalidReason(["g", "m"])).toBeNull();
    expect(invalidReason(["alt+n"])).toBeNull();
    expect(invalidReason(["f2"])).toBeNull();
  });
});

describe("page keys", () => {
  it("warns when a global shortcut takes over a page key", () => {
    expect(pageKeyClashes(["g", "i"], PAGE_KEYS).map((p) => p.label)).toEqual(["Inbox"]);
    // mail ignores Shift, so ⇧C would also compose there
    expect(pageKeyClashes(["shift+c"], PAGE_KEYS).map((p) => p.label)).toContain("Compose");
    expect(pageKeyClashes(["shift+m", "n"], PAGE_KEYS)).toEqual([]);
  });
});

describe("effectiveBindings", () => {
  it("applies overrides and turned-off shortcuts", () => {
    const d = [
      { id: "a", keys: ["shift+m", "n"] },
      { id: "b", keys: ["shift+p", "n"] },
      { id: "c", keys: null },
    ];
    expect(effectiveBindings(d, { a: ["alt+n"], b: null, c: ["shift+x", "y"] })).toEqual([
      { id: "a", keys: ["alt+n"] },
      { id: "c", keys: ["shift+x", "y"] },
    ]);
  });
});

describe("fuzzy", () => {
  it("prefers a prefix over a word start over a scattered match", () => {
    const pre = fuzzy("New mail", "new")!.score;
    const word = fuzzy("Mail drafts new", "new")!.score;
    const scattered = fuzzy("Never ending wish", "new")!.score;
    expect(pre).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(scattered);
  });
  it("matches across words and returns highlight indexes", () => {
    expect(fuzzy("New calendar event", "nce")?.idx).toEqual([0, 4, 13]);
    expect(fuzzy("Mail", "xyz")).toBeNull();
  });
  it("falls back to keywords without highlights", () => {
    expect(rank("New mail", "compose", "compose email")).toMatchObject({ idx: [] });
  });
});
