"use client";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { PillButton } from "@/components/ui/primitives";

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
    const content = document.getElementById("content");
    if (open && !d.open) {
      d.showModal();
      if (content) content.style.overflow = "hidden";
    } else if (!open && d.open) d.close();
    return () => {
      if (content) content.style.overflow = "";
    };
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
        "bg-card border-border text-text m-auto w-[min(560px,calc(100vw-32px))] rounded-[24px] border p-0 backdrop:bg-[rgba(8,8,7,.62)] backdrop:backdrop-blur-[3px]",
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
      <div className="flex flex-col gap-4 p-6">
        <span className="lbl">{title}</span>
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
