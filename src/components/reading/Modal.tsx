"use client";
// Modal on the native <dialog>: dims the page, traps focus, Esc closes, focus returns (VITA-118).
import { X } from "lucide-react";
import { useEffect, useRef } from "react";

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 480,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      document.documentElement.style.overflow = "hidden";
    }
    if (!open && d.open) d.close();
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        // Esc: let the parent decide (it may keep the dialog open, e.g. during an upload).
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      data-glass=""
      className="border-border-strong text-text rounded-card shadow-overlay backdrop:bg-scrim bg-(--color-card) m-auto w-[calc(100%-32px)] border p-0"
      style={{ maxWidth: width }}
    >
      {open && (
        <div className="flex flex-col gap-5 px-4 py-4 sm:px-5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-text text-[17px] font-medium tracking-[-0.02em]">{title}</span>
            <button onClick={onClose} aria-label="Close" className="text-muted hover:text-text hover:bg-card-hover grid h-9 w-9 rounded-full cursor-pointer place-items-center transition-colors duration-150">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
