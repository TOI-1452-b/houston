"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/* Small controls for the mail settings page (design: MailSettings.dc.html). */

export const fld =
  "bg-ground border border-line rounded-xl text-text px-3.5 py-2.5 text-sm outline-none focus:border-border-strong placeholder:text-faint";

export function SettingsCard({ id, label, children, className }: { id: string; label: string; children: React.ReactNode; className?: string }) {
  return (
    <section
      id={id}
      data-card=""
      aria-label={label}
      className={cn("bg-card border-border flex scroll-mt-4 flex-col gap-4 rounded-3xl border px-7 py-6", className)}
    >
      {children}
    </section>
  );
}

export function Inner({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("bg-inner flex flex-col gap-2 rounded-2xl px-4 py-3.5", className)}>{children}</div>;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative h-[22px] w-[38px] shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50", checked ? "bg-text" : "bg-border-strong")}
    >
      <span className={cn("bg-ground absolute top-[3px] h-4 w-4 rounded-full transition-[left] motion-reduce:transition-none", checked ? "left-[19px]" : "left-[3px]")} />
    </button>
  );
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-text h-4 w-4" />
      <span>{children}</span>
    </label>
  );
}

/** ⓘ tip: opens on hover and click/Enter, ~150 ms close delay, Esc closes (VITA-118). */
export function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const show = () => {
    if (t.current) clearTimeout(t.current);
    const r = ref.current?.getBoundingClientRect();
    if (r) setFlip(r.left + 380 > window.innerWidth);
    setOpen(true);
  };
  const hide = () => {
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => setOpen(false), 150);
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <span ref={ref} className="relative inline-flex" onMouseEnter={show} onMouseLeave={hide}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => (open ? setOpen(false) : show())} className="text-muted hover:text-text grid h-5 w-5 cursor-pointer place-items-center rounded-full text-[13px]">
        ⓘ
      </button>
      {open && (
        <span
          role="tooltip"
          className={cn(
            "bg-inner border-border-strong text-text-soft absolute top-6 z-50 flex w-[360px] max-w-[80vw] flex-col gap-1.5 rounded-2xl border p-4 text-[13px] leading-relaxed shadow-[0_12px_40px_rgba(0,0,0,.5)]",
            flip ? "right-0" : "left-0",
          )}
        >
          {children}
        </span>
      )}
    </span>
  );
}

/** Modal with dimmed page, scroll lock, Esc, focus trap (VITA-118). */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const content = document.getElementById("content");
    const overflow = content?.style.overflow;
    if (content) content.style.overflow = "hidden";
    const el = ref.current;
    el?.querySelector<HTMLElement>("input, select, textarea, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && el) {
        const f = [...el.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input, select, textarea")];
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (content) content.style.overflow = overflow ?? "";
      prev?.focus();
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={cn("bg-card border-border-strong flex max-h-[90dvh] w-full flex-col gap-4 overflow-y-auto rounded-3xl border p-6", wide ? "max-w-[720px]" : "max-w-[520px]")}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[17px] font-medium">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="text-muted hover:text-text hover:bg-inner grid h-8 w-8 cursor-pointer place-items-center rounded-full">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
