"use client";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { PillButton } from "@/components/ui/primitives";
import { lockContentScroll } from "@/components/ui/scroll-lock";

/**
 * Modal built on <dialog>: dims the page, traps focus, Esc closes, focus returns
 * to the opener afterwards (VITA-118 §4). Locks the content area's scroll while open.
 */
export function Dialog({
  open,
  onClose,
  label,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
    if (!open) return;
    return lockContentScroll();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cn(
        "bg-card border-border-strong text-text rounded-card shadow-overlay backdrop:bg-scrim m-auto w-[min(560px,calc(100vw-32px))] border p-0",
        className,
      )}
    >
      {open && children}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  text,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  text: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} label={title}>
      <div className="flex flex-col gap-4 p-6 max-sm:p-4">
        <span className="text-text text-[17px] leading-6 font-medium tracking-[-0.02em]">{title}</span>
        <p className="text-text-soft m-0 text-[15px] leading-relaxed">{text}</p>
        <div className="flex justify-end gap-2 pt-2">
          <PillButton variant="ghost" onClick={onClose} autoFocus>
            Keep
          </PillButton>
          <PillButton variant="danger" onClick={onConfirm}>
            {confirmLabel}
          </PillButton>
        </div>
      </div>
    </Dialog>
  );
}
