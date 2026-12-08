"use client";
// Hover card (300 ms delay, set by the caller). Placed beside the event, never over it,
// and always inside the window (flips left / below / above as needed).
import { useLayoutEffect, useRef, useState } from "react";
import type { CalendarView, Occurrence } from "./types";
import { formatRange } from "./format";
import { Lock } from "./TimeGrid";

const W = 300;
const GAP = 8;

export function HoverCard({ occ, anchor, calendars, tz, onEnter, onLeave }: { occ: Occurrence; anchor: DOMRect; calendars: CalendarView[]; tz: string; onEnter: () => void; onLeave: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 180;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if (anchor.right + GAP + W <= vw - GAP) {
      left = anchor.right + GAP;
      top = clamp(anchor.top, GAP, vh - h - GAP);
    } else if (anchor.left - GAP - W >= GAP) {
      left = anchor.left - GAP - W;
      top = clamp(anchor.top, GAP, vh - h - GAP);
    } else {
      // Narrow screen: below the event, else above. Never covering it.
      left = clamp(anchor.left, GAP, vw - W - GAP);
      top = anchor.bottom + GAP + h <= vh - GAP ? anchor.bottom + GAP : Math.max(GAP, anchor.top - GAP - h);
    }
    setPos({ left, top });
  }, [anchor]);

  const cal = calendars.find((c) => c.id === occ.calendarId);
  const sources = occ.sources.map((s) => calendars.find((c) => c.id === s.calendarId)).filter(Boolean) as CalendarView[];
  return (
    <div
      ref={ref}
      role="tooltip"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className="bg-inner border-border-strong fixed z-50 flex flex-col gap-2 rounded-2xl border p-4 shadow-[0_12px_32px_rgba(0,0,0,.5)]"
      style={{ width: W, maxWidth: "calc(100vw - 16px)", left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
    >
      <div className="flex items-start gap-2">
        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: cal?.color }} />
        <span className="text-[15px] leading-snug font-medium">{occ.title}</span>
      </div>
      <span className="text-text-soft font-mono text-[12px]">
        {formatRange(occ.start, occ.end, tz, occ.allDay)}
        {occ.recurring && " · repeats"}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {sources.map((c) => (
          <span key={c.id} className="bg-chip inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[10px] text-[#C9C6BE]">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: c.color }} />
            {c.fullName}
            {!c.canWrite && <Lock />}
          </span>
        ))}
        {occ.conflictWith.length > 0 && <span className="text-accent rounded-full bg-[rgba(240,138,110,.14)] px-2 py-0.5 font-mono text-[10px]">Conflict</span>}
        {occ.busyBlockerOf != null && <span className="bg-chip text-muted rounded-full px-2 py-0.5 font-mono text-[10px]">Busy blocker</span>}
      </div>
      {occ.location && <span className="text-text-soft text-[13px]">{occ.location}</span>}
      {occ.attendeeNames.length > 0 && (
        <span className="text-muted text-[12px]">
          {occ.attendeeNames.join(", ")}
          {occ.attendeeCount > occ.attendeeNames.length ? ` +${occ.attendeeCount - occ.attendeeNames.length}` : ""}
          {occ.myResponse && occ.myResponse !== "accepted" ? ` · you: ${occ.myResponse === "needsAction" ? "no response" : occ.myResponse}` : ""}
        </span>
      )}
      {occ.notesPreview && <p className="text-muted m-0 line-clamp-3 text-[12px] whitespace-pre-line">{occ.notesPreview}</p>}
      {occ.videoLink && (
        <a href={occ.videoLink} target="_blank" rel="noreferrer" className="bg-text text-ground mt-1 w-fit rounded-full px-3.5 py-1.5 text-[12px] font-medium no-underline hover:bg-white">
          Join {videoName(occ.videoLink)}
        </a>
      )}
    </div>
  );
}

export function videoName(url: string) {
  if (/meet\.google/.test(url)) return "Meet";
  if (/teams\./.test(url)) return "Teams";
  if (/zoom\.us/.test(url)) return "Zoom";
  return "call";
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(v, b));
