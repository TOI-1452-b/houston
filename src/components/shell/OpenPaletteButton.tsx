"use client";
import { Search } from "lucide-react";
import { openPalette } from "./palette-events";

/**
 * Global search field in the header (VITA-140): a field from `sm`, a round icon button on phones,
 * so the header stays one row at every width.
 */
export function OpenPaletteButton() {
  return (
    <>
      <button
        onClick={openPalette}
        aria-label="Search or ask Claude (⌘K)"
        aria-keyshortcuts="Meta+K"
        className="bg-card border-border text-muted hover:border-border-strong hidden h-10 min-w-0 flex-auto cursor-pointer items-center gap-2.5 rounded-full border pr-2 pl-4 text-left transition-colors sm:flex"
      >
        <Search size={15} aria-hidden className="shrink-0" />
        <span className="flex-1 truncate">Ask Claude, search or jump…</span>
        <kbd className="bg-chip rounded-lg px-2 py-0.5 font-mono text-[11px]">⌘K</kbd>
      </button>
      <button
        onClick={openPalette}
        aria-label="Search or ask Claude"
        title="Search (⌘K)"
        className="bg-card border-border hover:bg-inner hover:border-border-strong grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full border transition-colors sm:hidden"
      >
        <Search size={17} className="text-[#C9C6BE]" aria-hidden />
      </button>
    </>
  );
}
