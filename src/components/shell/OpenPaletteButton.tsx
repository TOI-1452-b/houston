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
        aria-label="Search everything (⌘K or /)"
        aria-keyshortcuts="Meta+K /"
        className="bg-inner border-border text-muted hover:border-border-strong hover:text-text-soft rounded-inner hidden h-9 min-w-0 flex-auto cursor-pointer items-center gap-2.5 border pr-1.5 pl-3 text-left transition-colors duration-150 sm:flex"
      >
        <Search size={15} aria-hidden className="shrink-0" />
        <span className="flex-1 truncate">Search or jump to…</span>
        <kbd className="border-border bg-card rounded-chip border px-1.5 py-0.5 font-mono text-[11px]">⌘K</kbd>
      </button>
      <button
        onClick={openPalette}
        aria-label="Search everything"
        title="Search (⌘K or /)"
        className="bg-card border-border hover:bg-card-hover hover:border-border-strong rounded-inner grid h-9 w-9 shrink-0 cursor-pointer place-items-center border transition-colors duration-150 sm:hidden"
      >
        <Search size={17} className="text-text-soft" aria-hidden />
      </button>
    </>
  );
}
