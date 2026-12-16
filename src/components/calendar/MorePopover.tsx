"use client";
// "+n more" popover for overlapping events that don't fit side by side (ux-rules 5.4/5.5).
// Placed beside the strip that opened it (never over it), closes on Esc and outside click.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CalendarView, Occurrence } from "./types";
import { calendarName, formatRange } from "./format";
import { frost } from "./Menu";
import { cn } from "@/lib/cn";

const W = 260;
const GAP = 8;

export function MorePopover({
  anchor,
  title,
  events,
  calendars,
  tz,
  onOpen,
  onClose,
}: {
  anchor: DOMRect;
  title: string;
  events: Occurrence[];
  calendars: CalendarView[];
  tz: string;
  onOpen: (o: Occurrence) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 160;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const top = Math.min(Math.max(GAP, anchor.top), vh - h - GAP);
    if (anchor.right + GAP + W <= vw - GAP) setPos({ left: anchor.right + GAP, top });
    else if (anchor.left - GAP - W >= GAP) setPos({ left: anchor.left - GAP - W, top });
    else
      setPos({
        left: Math.max(GAP, vw - W - GAP),
        top: anchor.bottom + GAP + h <= vh - GAP ? anchor.bottom + GAP : Math.max(GAP, anchor.top - GAP - h),
      });
  }, [anchor]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (ref.current?.contains(t) || t?.closest("[aria-haspopup=dialog][aria-expanded=true]")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);

  const cal = (id: number) => calendars.find((c) => c.id === id);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`More events, ${title}`}
      className={cn("bg-card border-border-strong rounded-card shadow-overlay fixed z-50 flex flex-col gap-1 border p-2", frost)}
      style={{ width: W, left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
    >
      <span className="text-muted px-2 pt-1 pb-0.5 text-[12px]">
        {events.length} more on {title}
      </span>
      {events.map((o) => {
        const color = cal(o.calendarId)?.color ?? "var(--color-muted)";
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => onOpen(o)}
            className="bg-inner hover:bg-card-hover rounded-inner flex min-w-0 cursor-pointer flex-col gap-0.5 px-2.5 py-2 text-left transition-colors duration-150"
            style={{ borderLeft: `3px solid ${color}` }}
          >
            <span className="line-clamp-2 text-[13px] leading-snug" title={o.title}>
              {o.title}
            </span>
            <span className="text-muted text-[11px]">
              {!o.allDay && (
                <>
                  <span className="num font-mono">{formatRange(o.start, o.end, tz, false)}</span>{" "}
                </>
              )}
              {(() => {
                const c = cal(o.calendarId);
                return c ? calendarName(c) : "";
              })()}
              {o.conflictWith.length > 0 && <span className="text-accent-text"> (overlaps)</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
