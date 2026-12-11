"use client";
// One channel per notification type: a segmented radio group (Email / Telegram / WhatsApp / Off).
// Only channels that can send are offered; a saved choice whose channel stopped working stays
// visible (marked) so the row tells the truth. Arrow keys move and select, like native radios.
import { useRef } from "react";
import { cn } from "@/lib/cn";

export type PickerOption<T extends string> = { value: T; label: string; broken?: boolean; title?: string };

export function ChannelPicker<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  /** Accessible name, e.g. "Channel for reminders". */
  label: string;
  options: PickerOption<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const current = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  const move = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (current + step + options.length) % options.length;
    onChange(options[n].value);
    ref.current?.querySelectorAll<HTMLElement>('[role="radio"]')[n]?.focus();
  };

  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onKeyDown={move}
      className="bg-ground border-border inline-flex shrink-0 flex-nowrap self-start gap-0.5 rounded-full border p-[3px]"
    >
      {options.map((o, i) => {
        const on = i === current && o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={i === current ? 0 : -1}
            title={o.title}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12.5px] whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed",
              on
                ? o.broken
                  ? "text-accent bg-[rgba(240,138,110,.14)]"
                  : o.value === "off"
                    ? "bg-chip text-text"
                    : "bg-text text-ground"
                : "text-muted hover:text-text",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
