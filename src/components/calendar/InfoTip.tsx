"use client";
// ⓘ setup guide popover: opens on hover and click/Enter, closes after ~150 ms, Esc closes, flips at the window edge.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 150);
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false), btn.current?.focus());
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  // Fixed position so scroll containers (dialogs) never clip it; flips above / left at the window edge.
  useLayoutEffect(() => {
    if (!open || !btn.current || !pop.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = pop.current.offsetHeight;
    const w = pop.current.offsetWidth;
    const below = r.bottom + 8 + h <= window.innerHeight - 8 || r.top - 8 - h < 8;
    const top = below ? Math.min(r.bottom + 8, window.innerHeight - h - 8) : r.top - 8 - h;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    setPos({ left, top: Math.max(8, top) });
  }, [open]);
  return (
    <span className="relative inline-flex" onMouseEnter={show} onMouseLeave={hide}>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="border-line text-muted hover:text-text grid h-5 w-5 cursor-pointer place-items-center rounded-full border font-mono text-[11px] leading-none"
      >
        i
      </button>
      {open && (
        <div
          ref={pop}
          role="dialog"
          aria-label={label}
          className="bg-inner border-border-strong fixed z-50 w-[min(360px,calc(100vw-16px))] rounded-2xl border p-4 text-[13px] leading-relaxed shadow-[0_12px_32px_rgba(0,0,0,.5)]"
          style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
        >
          {children}
        </div>
      )}
    </span>
  );
}
