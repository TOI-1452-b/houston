// TEMPORARY: comparison switch for the unread highlight (?hl=a|b|c). Remove once one variant is picked.
// The choice is remembered for the tab, so opening a thread or switching boxes keeps it.
import { useSyncExternalStore } from "react";

export type UnreadVariant = "now" | "a" | "b" | "c";

function read(): UnreadVariant {
  try {
    const p = new URLSearchParams(window.location.search).get("hl");
    if (p) sessionStorage.setItem("mail-hl", p);
    const v = p ?? sessionStorage.getItem("mail-hl");
    return v === "a" || v === "b" || v === "c" ? v : "now";
  } catch {
    return "now";
  }
}

export function useUnreadVariant(): UnreadVariant {
  return useSyncExternalStore(
    () => () => {},
    read,
    () => "now",
  );
}

/** Class names for one list row in the given variant. */
export function rowLook(v: UnreadVariant, unread: boolean) {
  switch (v) {
    case "a":
    case "c":
      // Weight and contrast only: unread is bright and bold, read rows step back.
      return {
        dot: null,
        sender: unread ? "font-semibold text-text" : "font-normal text-text-soft",
        subject: unread ? "font-medium text-text" : "text-muted",
        snippet: unread ? "text-muted" : "text-faint",
        time: unread ? "text-text" : "text-muted",
      };
    case "b":
      // Accent dot in the gutter plus weight; read rows only slightly softer.
      return {
        dot: unread ? "bg-accent" : "bg-transparent",
        sender: unread ? "font-semibold text-text" : "font-normal text-text-soft",
        subject: unread ? "text-text" : "text-text-soft",
        snippet: "text-muted",
        time: unread ? "text-text" : "text-muted",
      };
    default:
      return {
        dot: unread ? "bg-text" : "bg-transparent",
        sender: unread ? "font-medium" : "font-normal",
        subject: "text-text",
        snippet: "text-muted",
        time: "",
      };
  }
}
