"use client";
// Client state of the user's shortcuts, shared by the launcher, the key engine, the cheat sheet and
// Settings › Shortcuts (which renders in another layout slot, hence a module store, not context).
import { useMemo, useSyncExternalStore } from "react";
import { effectiveBindings, type Binding, type ShortcutOverrides } from "@/lib/shortcuts/match";
import { isApple, type Step } from "@/lib/shortcuts/keys";
import { SHORTCUT_ACTIONS } from "@/lib/shortcuts/registry";

let overrides: ShortcutOverrides = {};
let seeded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** First server value wins until the user saves; later server renders only refresh it. */
export function seedOverrides(o: ShortcutOverrides) {
  if (seeded && JSON.stringify(o) === JSON.stringify(overrides)) return;
  seeded = true;
  overrides = o;
  emit();
}
export function setOverrides(o: ShortcutOverrides) {
  seeded = true;
  overrides = o;
  emit();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useOverrides(): ShortcutOverrides {
  return useSyncExternalStore(
    subscribe,
    () => overrides,
    () => overrides,
  );
}

const DEFAULTS = SHORTCUT_ACTIONS.map((a) => ({ id: a.id, keys: a.defaultKeys }));

/** Current keys per action id (absent = none). */
export function useKeysById(): Map<string, Step[]> {
  const o = useOverrides();
  return useMemo(() => new Map(effectiveBindings(DEFAULTS, o).map((b) => [b.id, b.keys])), [o]);
}

export function useBindings(): Binding[] {
  const o = useOverrides();
  return useMemo(() => effectiveBindings(DEFAULTS, o), [o]);
}

/**
 * Another app dialog is open (settings modal, a native <dialog> in the top layer). Global keys stay
 * away then: the launcher would open behind it (QA SHELL-1). Our own overlays carry data-cc-overlay.
 */
export const foreignModalOpen = () => !!document.querySelector('[aria-modal="true"]:not([data-cc-overlay]), dialog[open]');

const noop = () => () => {};
/** ⌘ vs Ctrl labels. The server renders Apple caps; other platforms correct it after hydration. */
export function useApple(): boolean {
  return useSyncExternalStore(noop, isApple, () => true);
}

/* Opening the launcher and cheat sheet from anywhere (settings, header button, cheat sheet). */
export const LAUNCHER_EVENT = "cc:open-palette";
export const HELP_EVENT = "cc:shortcuts-help";
export type LauncherRequest = { record?: string; pick?: string };
export const openLauncher = (detail: LauncherRequest = {}) => window.dispatchEvent(new CustomEvent(LAUNCHER_EVENT, { detail }));
export const openShortcutHelp = () => window.dispatchEvent(new Event(HELP_EVENT));
