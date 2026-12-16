"use client";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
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
      // showModal() focuses the first focusable element (the close button), which would swallow
      // typing right after opening: put the caret in the first field instead.
      d.querySelector<HTMLElement>("input:not([type=hidden]):not([tabindex='-1']), textarea, select")?.focus();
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
        "bg-card border-border-strong text-text rounded-card shadow-overlay backdrop:bg-scrim m-auto w-[min(480px,calc(100vw-32px))] border p-0",
        className,
      )}
    >
      {open && (
        <div className="flex flex-col gap-5 px-5 py-5 sm:px-6">
          <div className="flex items-center justify-between">
            <h2 className="text-text m-0 text-[17px] font-medium tracking-[-0.02em]">{title}</h2>
            <button
              type="button"
              aria-label="Close"
              title="Close (Esc)"
              onClick={onClose}
              className="text-muted hover:text-text hover:bg-chip rounded-inner -mr-1.5 inline-flex size-8 cursor-pointer items-center justify-center transition-colors duration-150"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
