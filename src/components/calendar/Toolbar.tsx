"use client";
// Title-row controls: view switch, ‹ Today ›, New event. Keyboard shortcuts live in CalendarApp.
// One row at every width: on phones the view switch is a compact select and "New event" an icon.
import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Segmented } from "@/components/ui/controls";
import type { ViewMode } from "./types";
import { calendarHref, shiftDate } from "./nav";

const VIEWS: { value: ViewMode; label: string; title: string }[] = [
  { value: "day", label: "Day", title: "Day view (D)" },
  { value: "week", label: "Week", title: "Week view (W)" },
  { value: "month", label: "Month", title: "Month view (M)" },
];

export function CalendarToolbar({
  view,
  date,
  today,
  hasViewParam,
}: {
  view: ViewMode;
  date: string;
  today: string;
  hasViewParam: boolean;
}) {
  const router = useRouter();
  // Narrow desktop windows the server could not detect as a phone: Day view by default.
  useEffect(() => {
    if (!hasViewParam && view !== "day" && window.matchMedia("(max-width: 640px)").matches)
      router.replace(calendarHref("day", date), { scroll: false });
  }, [hasViewParam, view, date, router]);

  // The next range loads on the server: show that within 100 ms (ux-rules 4.8) instead of a dead click.
  const [pending, startNav] = useTransition();
  const go = (v: ViewMode, d: string) => startNav(() => router.push(calendarHref(v, d), { scroll: false }));
  const unit = view === "day" ? "day" : view === "week" ? "week" : "month";
  const icon =
    "bg-chip hover:bg-[#2A2A28] text-text grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-full transition-colors";
  return (
    <div className="flex flex-nowrap items-center gap-2" role="toolbar" aria-label="Calendar view and dates" aria-busy={pending}>
      <span role="status" aria-live="polite" className={cn("text-muted text-[12px]", !pending && "sr-only")}>
        {pending ? "Loading…" : ""}
      </span>
      <span className="hidden sm:contents">
        <Segmented label="View" options={VIEWS} value={view} onChange={(v) => go(v, date)} />
      </span>
      <label className="relative sm:hidden">
        <span className="sr-only">View</span>
        <select
          value={view}
          onChange={(e) => go(e.target.value as ViewMode, date)}
          className="bg-chip text-text h-9 cursor-pointer appearance-none rounded-full pr-8 pl-3.5 text-[13px]"
        >
          {VIEWS.map((v) => (
            <option key={v.value} value={v.value}>
              {v.label}
            </option>
          ))}
        </select>
        <svg
          viewBox="0 0 10 6"
          width="10"
          height="6"
          aria-hidden
          className="text-muted pointer-events-none absolute top-1/2 right-3 -translate-y-1/2"
        >
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      </label>
      <span className="flex items-center gap-1">
        <button
          className={icon}
          aria-label={`Previous ${unit}`}
          title="Previous (←)"
          onClick={() => go(view, shiftDate(view, date, -1))}
        >
          <Chevron dir="left" />
        </button>
        <button
          className={cn(
            "bg-chip text-text h-9 cursor-pointer rounded-full px-3.5 text-[13px] whitespace-nowrap transition-colors hover:bg-[#2A2A28]",
            date === today && "text-muted",
          )}
          title="Today (T)"
          onClick={() => go(view, today)}
        >
          Today
        </button>
        <button
          className={icon}
          aria-label={`Next ${unit}`}
          title="Next (→)"
          onClick={() => go(view, shiftDate(view, date, 1))}
        >
          <Chevron dir="right" />
        </button>
      </span>
      <button
        className="bg-text text-ground inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-white sm:px-3.5"
        title="New event (N)"
        aria-label="New event"
        onClick={() => window.dispatchEvent(new CustomEvent("calendar:new"))}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
          <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <span className="hidden sm:inline">New event</span>
      </button>
    </div>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path
        d={dir === "left" ? "M10 3 5 8l5 5" : "M6 3l5 5-5 5"}
        stroke="currentColor"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
