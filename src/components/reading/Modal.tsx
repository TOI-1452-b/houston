"use client";
// Modal on the native <dialog>: dims the page, traps focus, Esc closes, focus returns (VITA-118).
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
      className="bg-card border-border text-text m-auto w-[calc(100%-32px)] rounded-[24px] border p-0 backdrop:bg-black/60"
      style={{ maxWidth: width }}
    >
      {open && (
        <div className="flex flex-col gap-5 px-7 py-6">
          <div className="flex items-center justify-between gap-3">
            <span className="lbl text-text">{title}</span>
            <button onClick={onClose} aria-label="Close" className="text-muted hover:text-text hover:bg-inner grid h-8 w-8 cursor-pointer place-items-center rounded-full">
              ×
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
