"use client";
// Client side of the settings modal URL (`?settings=<section>.<row>`). Opening goes through the
// SettingsController (in the app layout) so it can show the dialog frame at once and remember
// where it was opened from: closing then goes back in history instead of adding an entry.
export { urlWithSettings } from "@/lib/settings-sections";

export const OPEN_SETTINGS_EVENT = "cc:open-settings";
export const CLOSE_SETTINGS_EVENT = "cc:close-settings";

/** Opens the modal at a section/row ("" = no particular section). */
export function openSettings(target = "") {
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { target } }));
}

/** Asks the open modal to close (it asks first when something is unsaved). */
export function requestCloseSettings() {
  window.dispatchEvent(new Event(CLOSE_SETTINGS_EVENT));
}

/** Shared state between the controller and the modal (one modal per window). */
export const settingsNav: {
  /** URL (without the param) the modal was pushed from in this session; null = landed on it. */
  pushedFrom: string | null;
  /** Element that opened the modal, focused again when it closes. */
  opener: HTMLElement | null;
} = { pushedFrom: null, opener: null };
