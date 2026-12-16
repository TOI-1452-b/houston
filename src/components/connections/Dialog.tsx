"use client";
// Modal for the connections flows: Esc and outside click close, focus is trapped and restored.
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const content = document.getElementById("content");
    const overflow = content?.style.overflow;
    if (content) content.style.overflow = "hidden";
    const el = ref.current;
    el?.querySelector<HTMLElement>("input:not([readonly]), button[data-autofocus], a[data-autofocus]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      }
      if (e.key === "Tab" && el) {
        const f = [...el.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select, textarea")];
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
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (content) content.style.overflow = overflow ?? "";
      prev?.focus?.();
    };
  }, []);
  return (
    <div className="bg-scrim fixed inset-0 z-50 grid place-items-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn("bg-overlay border-border-strong flex max-h-[90dvh] w-full flex-col gap-4 rounded-card shadow-overlay overflow-y-auto overscroll-contain border p-6", wide ? "max-w-[600px]" : "max-w-[480px]")}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="m-0 text-[17px] font-medium">{title}</h2>
          <button type="button" aria-label="Close" title="Close" onClick={onClose} className="text-muted hover:text-text hover:bg-card-hover grid h-9 w-9 rounded-full cursor-pointer place-items-center transition-colors duration-150">
            <X size={16} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Numbered how-to steps: the content really is a sequence. */
export function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="text-muted m-0 flex list-decimal flex-col gap-2 pl-5 text-[13px] leading-relaxed [&_b]:text-text [&_b]:font-medium">{children}</ol>;
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-bad bg-bad-soft rounded-inner m-0 px-3.5 py-2.5 text-[13px]">
      {children}
    </p>
  );
}

export function OkNote({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="text-ok bg-ok-soft rounded-inner m-0 px-3.5 py-2.5 text-[13px]">
      {children}
    </div>
  );
}

export const code = "bg-inner border-line rounded-chip border px-1 font-mono text-[12px] text-text";
