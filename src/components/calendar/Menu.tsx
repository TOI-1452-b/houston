"use client";
// Small popover menu for the calendar page: opens below its trigger (above when there is no room,
// never over it), closes on Esc, outside click, scroll and after an item ran (ux-rules 5.4).
// Fixed-positioned so scroll areas (the calendar list) don't clip it.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/**
 * Overlays and sticky bars that sit inside a glass panel: the global "panels inside panels do not
 * frost twice" rule would leave them see-through, so they frost explicitly (important beats it).
 */
export const frost = "[-webkit-backdrop-filter:blur(var(--blur-glass))_saturate(1.5)]! [backdrop-filter:blur(var(--blur-glass))_saturate(1.5)]!";

export function Menu({
  label,
  trigger,
  triggerClassName,
  children,
  width = 208,
  align = "left",
}: {
  /** Accessible name of the trigger, e.g. "Personal options". */
  label: string;
  trigger: React.ReactNode;
  triggerClassName?: string;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  width?: number;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // Position straight on the DOM node: measured after render, no extra render pass.
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el || !root.current) return;
    const r = root.current.getBoundingClientRect();
    const left = Math.min(Math.max(8, align === "right" ? r.right - width : r.left), window.innerWidth - width - 8);
    const below = r.bottom + 6;
    el.style.left = `${left}px`;
    el.style.top = `${below + el.offsetHeight <= window.innerHeight - 8 ? below : Math.max(8, r.top - 6 - el.offsetHeight)}px`;
  }, [open, align, width]);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      root.current?.querySelector<HTMLElement>("button")?.focus();
    };
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onScroll = (e: Event) => !pop.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <span ref={root} className="relative inline-flex shrink-0">
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn("cursor-pointer transition-colors", triggerClassName)}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={pop}
          id={id}
          role="group"
          aria-label={label}
          className={cn("bg-card border-border-strong rounded-card shadow-overlay fixed z-50 flex flex-col border p-1 text-[13px]", frost)}
          style={{ width, left: -9999, top: -9999 }}
        >
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </span>
  );
}

export const menuItem =
  "hover:bg-card-hover rounded-inner flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left transition-colors duration-150 disabled:cursor-default disabled:opacity-50";
