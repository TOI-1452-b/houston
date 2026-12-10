"use client";
// Header gear: opens the settings modal over the current page (⌘, does the same).
import { Settings } from "lucide-react";
import { SettingsLink } from "@/components/settings/SettingsLink";

export function GearLink() {
  return (
    <SettingsLink
      to=""
      aria-label="Settings"
      title="Settings (⌘,)"
      aria-keyshortcuts="Meta+Comma Control+Comma"
      className="group bg-card border-border hover:bg-inner hover:border-border-strong grid h-10 w-10 shrink-0 place-items-center rounded-full border transition-colors"
    >
      <Settings
        size={18}
        className="text-[#C9C6BE] transition-transform duration-200 ease-out group-hover:rotate-45"
        aria-hidden
      />
    </SettingsLink>
  );
}
