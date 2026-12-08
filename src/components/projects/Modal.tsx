"use client";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/**
 * Modal overlay (VITA-118 §4): native <dialog> → dims the page, makes it inert (focus trapped),
 * Esc closes, focus returns to the opener, content area scroll is locked while open.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const content = document.getElementById("content");
    if (open && !d.open) {
      opener.current = document.activeElement as HTMLElement | null;
      d.showModal();
      if (content) content.style.overflow = "hidden";
    } else if (!open && d.open) {
      d.close();
    }
    return () => {
      if (content) content.style.overflow = "";
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={() => {
        opener.current?.focus?.();
        if (open) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cn(
        "bg-card border-border text-text m-auto w-[min(480px,calc(100vw-32px))] rounded-[24px] border p-0 backdrop:bg-black/60",
        className,
      )}
    >
      {open && (
        <div className="flex flex-col gap-5 px-7 py-6">
          <div className="flex items-center justify-between">
            <span className="lbl text-text">{title}</span>
            <button aria-label="Close" onClick={onClose} className="text-muted hover:text-text cursor-pointer px-1 text-lg leading-none">
              ×
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
