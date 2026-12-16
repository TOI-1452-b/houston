"use client";
// Outer frame of the settings modal: dimmed backdrop and the dialog box. Desktop: large centered
// dialog. Phones (< md): a full-screen sheet. The loading variant is shown by the controller while
// the server renders the sections.
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

export const backdropClass = "bg-scrim fixed inset-0 z-50 flex items-stretch justify-center md:items-center md:p-6";
export const dialogClass =
  "bg-card border-border-strong relative flex h-dvh w-full min-w-0 flex-col overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:p-0 md:h-[min(780px,calc(100dvh-48px))] md:max-w-[1080px] md:rounded-card md:border md:shadow-overlay";

export function CloseButton({ onClick }: { onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Close settings"
      title="Close (Esc)"
      className="text-muted hover:text-text hover:bg-card-hover grid size-9 rounded-full shrink-0 cursor-pointer place-items-center transition-colors duration-150"
    >
      <X size={18} aria-hidden />
    </button>
  );
}

export function SettingsFrame({ loading }: { loading?: boolean }) {
  return (
    <div className={backdropClass}>
      <div role="dialog" aria-modal="true" aria-label="Settings" aria-busy={loading} className={dialogClass}>
        <div className="border-line flex h-16 shrink-0 items-center justify-between gap-3 border-b px-5 md:px-6">
          <h2 className="m-0 text-[17px] font-medium">Settings</h2>
          <CloseButton />
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="border-line hidden w-[260px] shrink-0 border-r md:block" />
          <p className={cn("text-muted m-0 flex-1 p-6 text-[13px]")} role="status">
            Loading settings…
          </p>
        </div>
      </div>
    </div>
  );
}
