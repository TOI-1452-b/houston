"use client";
// Mounted once in the app layout. Opens the settings modal (⌘, / Ctrl+, toggles it, the gear,
// ⌘K and SettingsLink dispatch OPEN_SETTINGS_EVENT) by adding `?settings=…` to the current URL.
// While the server renders the sections it shows the empty dialog frame, so the click answers
// at once (ux-rules 4.8).
import { useEffect, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SETTINGS_PARAM } from "@/lib/settings-sections";
import { CLOSE_SETTINGS_EVENT, OPEN_SETTINGS_EVENT, settingsNav, urlWithSettings } from "./settings-nav";
import { SettingsFrame } from "./SettingsFrame";

export function SettingsController() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const isOpen = search.has(SETTINGS_PARAM);
  const [pending, start] = useTransition();

  useEffect(() => {
    const open = (target: string) => {
      if (search.has(SETTINGS_PARAM)) {
        // Already open: switch section in place (the modal listens for this too).
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (!settingsNav.opener && active && active !== document.body) settingsNav.opener = active;
      const from = urlWithSettings(pathname, search.toString(), null);
      settingsNav.pushedFrom = from;
      start(() => router.push(urlWithSettings(pathname, search.toString(), target), { scroll: false }));
    };
    const onOpen = (e: Event) => open((e as CustomEvent<{ target?: string }>).detail?.target ?? "");
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        if (search.has(SETTINGS_PARAM)) window.dispatchEvent(new Event(CLOSE_SETTINGS_EVENT));
        else open("");
      }
    };
    // Any plain link to this page with `?settings=…` (e.g. a Toggle's "Set up" link) goes through
    // here too, so it gets the instant frame and closing returns to where it was opened.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a");
      if (!a || !a.href || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname !== pathname || !url.searchParams.has(SETTINGS_PARAM)) return;
      if (search.has(SETTINGS_PARAM)) return; // the modal handles moves inside it
      e.preventDefault();
      e.stopPropagation();
      settingsNav.opener = a;
      open(url.searchParams.get(SETTINGS_PARAM) ?? "");
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick, true);
    };
  }, [router, pathname, search]);

  // The frame stays up until the real modal is in (or the navigation was dropped).
  if (!pending || isOpen) return null;
  return <SettingsFrame loading />;
}
