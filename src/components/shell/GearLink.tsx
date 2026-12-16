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
      className="group bg-card border-border hover:bg-card-hover hover:border-border-strong rounded-inner grid h-9 w-9 shrink-0 place-items-center border transition-colors duration-150"
    >
      <Settings
        size={18}
        className="text-text-soft group-hover:text-text transition-[color,transform] duration-200 ease-out group-hover:rotate-45"
        aria-hidden
      />
    </SettingsLink>
  );
}
