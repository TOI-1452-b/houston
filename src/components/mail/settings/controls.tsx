"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/* Small controls for the mail settings page (design: MailSettings.dc.html). */

export const fld =
  "bg-inner border border-border rounded-inner text-text min-h-9 px-3 py-2 text-[14px] hover:border-border-strong focus:border-border-strong focus-visible:outline-none focus-visible:border-focus placeholder:text-faint transition-colors duration-150";

export function SettingsCard({ id, label, children, className }: { id: string; label: string; children: React.ReactNode; className?: string }) {
  return (
    <section
      id={id}
      data-card=""
      aria-label={label}
      className={cn("bg-card border-border rounded-card flex scroll-mt-4 flex-col gap-4 border px-4 py-4 sm:px-5", className)}
    >
      {children}
    </section>
  );
}

export function Inner({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("bg-inner border-line rounded-inner flex flex-col gap-2 border px-4 py-3", className)}>{children}</div>;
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
      className={cn(
        "relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-accent border-accent" : "bg-inner border-border-strong",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "inline-block h-[18px] w-[18px] rounded-full transition-transform duration-150",
          checked ? "bg-accent-ink translate-x-[18px]" : "bg-muted translate-x-[2px]",
        )}
      />
    </button>
  );
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-blue h-4 w-4 cursor-pointer" />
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
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => (open ? setOpen(false) : show())} className="text-muted hover:text-text grid h-5 w-5 cursor-pointer place-items-center rounded-full text-[13px] transition-colors duration-150">
        ⓘ
      </button>
      {open && (
        <span
          role="tooltip"
          data-glass=""
          className={cn(
            "bg-[var(--color-card-hover)] border-border-strong rounded-card shadow-overlay text-text-soft absolute top-6 z-50 flex w-[360px] max-w-[80vw] flex-col gap-1.5 border p-4 text-[13px] leading-relaxed",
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
    <div className="bg-scrim fixed inset-0 z-50 grid place-items-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} data-glass="" className={cn("bg-[var(--color-card-hover)] border-border-strong rounded-card shadow-overlay flex max-h-[90dvh] w-full flex-col gap-4 overflow-y-auto border p-5 sm:p-6", wide ? "max-w-[720px]" : "max-w-[520px]")}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="m-0 text-[17px] font-medium tracking-[-0.02em]">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="text-muted hover:text-text hover:bg-chip grid h-9 w-9 rounded-full cursor-pointer place-items-center text-[18px] transition-colors duration-150">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
