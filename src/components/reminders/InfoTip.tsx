"use client";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/**
 * Round ⓘ button with a popover (VITA-117/118): opens on hover, focus, click/Enter and
 * tap; closes ~150 ms after leaving, on Esc and on outside click; flips to stay on screen.
 * The popover holds links, so it is a non-modal dialog, not a tooltip (tooltips can't contain
 * interactive content).
 */
export function InfoTip({ label, title, children }: { label: string; title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState({ x: false, y: false });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const id = useId();

  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = (delay = 150) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), delay);
  };

  useEffect(() => {
    if (!open) return;
    const r = pop.current?.getBoundingClientRect();
    if (r) setFlip({ x: r.right > window.innerWidth - 8, y: r.bottom > window.innerHeight - 8 });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <span ref={wrap} className="relative inline-flex" onMouseEnter={show} onMouseLeave={() => hide()}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={show}
        onFocus={show}
        onBlur={(e) => !wrap.current?.contains(e.relatedTarget as Node) && hide()}
        className="border-border-strong bg-card text-text-soft hover:text-text hover:bg-card-hover grid h-8 w-8 shrink-0 rounded-full cursor-pointer place-items-center border text-[13px] font-medium transition-colors duration-150"
      >
        i
      </button>
      {open && (
        <span
          ref={pop}
          id={id}
          role="dialog"
          aria-label={title}
          className={cn(
            "bg-card border-border-strong text-text-soft rounded-card shadow-overlay absolute z-30 flex w-[280px] flex-col gap-1.5 border p-4 text-[13px] leading-snug",
            // Inside the glass card: frost explicitly (the global rule turns nested frost off).
            "[-webkit-backdrop-filter:blur(var(--blur-glass))_saturate(1.5)]! [backdrop-filter:blur(var(--blur-glass))_saturate(1.5)]!",
            flip.y ? "bottom-full mb-2" : "top-full mt-2",
            flip.x ? "right-0" : "left-0",
          )}
          onFocus={show}
          onBlur={(e) => !wrap.current?.contains(e.relatedTarget as Node) && hide()}
        >
          <span className="text-text font-medium">{title}</span>
          {children}
        </span>
      )}
    </span>
  );
}
