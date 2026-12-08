"use client";
import { Search } from "lucide-react";
import { openPalette } from "./palette-events";

export function OpenPaletteButton({ compact }: { compact?: boolean }) {
  if (compact)
    return (
      <button
        onClick={openPalette}
        aria-label="Open command palette"
        className="bg-card border-border hover:bg-inner text-muted flex cursor-pointer items-center gap-2 rounded-full border py-2 pr-2 pl-3.5 text-[13px]"
      >
        <Search size={14} aria-hidden />
        <span className="bg-chip rounded-lg px-2 py-0.5 font-mono text-[11px]">⌘K</span>
      </button>
    );
  return (
    <button
      onClick={openPalette}
      aria-label="Open command palette"
      className="bg-card border-border text-muted hover:border-border-strong flex min-w-0 flex-auto cursor-pointer items-center gap-2.5 rounded-full border py-2 pr-2 pl-4 text-left"
    >
      <Search size={15} aria-hidden />
      <span className="flex-1 truncate">Ask Claude, search or jump…</span>
      <span className="bg-chip rounded-lg px-2 py-0.5 font-mono text-[11px]">⌘K</span>
    </button>
  );
}
