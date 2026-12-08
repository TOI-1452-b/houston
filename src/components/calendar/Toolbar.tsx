"use client";
// Header controls: Day / Week / Month, ‹ Today ›, + New event. Keyboard shortcuts live in CalendarApp.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import type { ViewMode } from "./types";
import { calendarHref, shiftDate } from "./nav";

export function CalendarToolbar({ view, date, today, hasViewParam }: { view: ViewMode; date: string; today: string; hasViewParam: boolean }) {
  const router = useRouter();
  // Phone width: Day view by default.
  useEffect(() => {
    if (!hasViewParam && window.matchMedia("(max-width: 640px)").matches) router.replace(calendarHref("day", date));
  }, [hasViewParam, date, router]);

  const go = (v: ViewMode, d: string) => router.push(calendarHref(v, d), { scroll: false });
  const btn = "bg-chip hover:bg-[#2A2A28] text-text cursor-pointer rounded-full px-3.5 py-2 text-[13px] whitespace-nowrap transition-colors";
  const label = view === "day" ? "day" : view === "week" ? "week" : "month";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="tablist" aria-label="View" className="bg-card border-border flex gap-1 rounded-full border p-1">
        {(["day", "week", "month"] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={v === view}
            title={`${v[0].toUpperCase()}${v.slice(1)} view (${v[0].toUpperCase()})`}
            onClick={() => go(v, date)}
            className={cn("cursor-pointer rounded-full px-3 py-1.5 text-[13px] capitalize transition-colors", v === view ? "bg-text text-ground" : "text-muted hover:text-text")}
          >
            {v}
          </button>
        ))}
      </div>
      <button className={btn} aria-label={`Previous ${label}`} title="Previous (←)" onClick={() => go(view, shiftDate(view, date, -1))}>
        ‹
      </button>
      <button className={btn} title="Today (T)" onClick={() => go(view, today)}>
        Today
      </button>
      <button className={btn} aria-label={`Next ${label}`} title="Next (→)" onClick={() => go(view, shiftDate(view, date, 1))}>
        ›
      </button>
      <button
        className="bg-text text-ground cursor-pointer rounded-full px-3.5 py-2 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-white"
        title="New event (N)"
        onClick={() => window.dispatchEvent(new CustomEvent("calendar:new"))}
      >
        + New event
      </button>
    </div>
  );
}
