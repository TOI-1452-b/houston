"use client";
// Shared controls (VITA-140, ux-rules 4.1–4.5): one control per job.
// - Toggle: on/off settings (no native checkboxes next to toggles).
// - Segmented: 2–4 exclusive options. More → a <select>.
// - FilterChips: one row of one kind of filter, state in the URL. More than 5 → dropdown/sidebar.
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useOptimistic, useRef, useTransition } from "react";
import { cn } from "@/lib/cn";

/* ---------- roving focus for tablists ---------- */

/** Arrow keys / Home / End move between tabs; returns the index to select, or null. */
function nextIndex(e: React.KeyboardEvent, current: number, count: number): number | null {
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
      return (current + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

function focusTab(list: HTMLElement | null, i: number) {
  const el = list?.querySelectorAll<HTMLElement>('[role="tab"]')[i];
  el?.focus();
  el?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/* ---------- Segmented ---------- */

/**
 * Segmented control for 2–4 exclusive options (view switches like Day/Week/Month, List/Chat).
 * Selection follows the arrow keys. Pass `href` per option to make each segment a link instead.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  label,
  size = "md",
}: {
  options: { value: T; label: string; href?: string; title?: string }[];
  value: T;
  onChange?: (v: T) => void;
  className?: string;
  /** Accessible name of the group, e.g. "View". */
  label?: string;
  size?: "sm" | "md";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const current = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const router = useRouter();

  const select = (i: number) => {
    const o = options[i];
    if (!o) return;
    if (o.href) router.push(o.href);
    else onChange?.(o.value);
    focusTab(ref.current, i);
  };

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      className={cn("bg-inner border-border rounded-inner inline-flex shrink-0 flex-nowrap gap-0.5 border p-0.5", className)}
      onKeyDown={(e) => {
        const n = nextIndex(e, current, options.length);
        if (n == null) return;
        e.preventDefault();
        select(n);
      }}
    >
      {options.map((o, i) => {
        const selected = i === current;
        const cls = cn(
          "rounded-chip inline-flex cursor-pointer items-center border font-medium whitespace-nowrap no-underline transition-colors duration-150",
          size === "md" ? "h-8 px-3 text-[13px]" : "h-7 px-2.5 text-[12px]",
          selected ? "bg-card border-border-strong text-text" : "text-muted hover:text-text border-transparent",
        );
        return o.href ? (
          <Link
            key={o.value}
            role="tab"
            href={o.href}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            title={o.title}
            className={cls}
          >
            {o.label}
          </Link>
        ) : (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            title={o.title}
            onClick={() => onChange?.(o.value)}
            className={cls}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- Toggle ---------- */

/**
 * On/off switch for settings. A feature that cannot work yet is shown off and disabled with a
 * "Set up" link (ux-rules 4.5): pass `setupHref`. With `name` it also posts in a plain <form>.
 */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
  setupHref,
  name,
  className,
  id,
  hideLabel,
}: {
  checked: boolean;
  onChange?: (next: boolean) => void;
  /** Label text; with `hideLabel` it is only read by screen readers. */
  label: React.ReactNode;
  hideLabel?: boolean;
  description?: React.ReactNode;
  disabled?: boolean;
  setupHref?: string;
  name?: string;
  className?: string;
  id?: string;
}) {
  const autoId = useId();
  const toggleId = id ?? autoId;
  const off = disabled || !!setupHref;
  const on = checked && !setupHref;
  return (
    <div className={cn("flex min-w-0 items-start justify-between gap-4", className)}>
      <label
        htmlFor={toggleId}
        className={cn(
          "flex min-w-0 flex-col gap-0.5",
          hideLabel && "sr-only",
          off ? "cursor-default" : "cursor-pointer",
        )}
      >
        <span id={`${toggleId}-l`} className={cn("text-[14px]", off ? "text-muted" : "text-text")}>
          {label}
        </span>
        {description && (
          <span id={`${toggleId}-d`} className="text-muted text-[12px] leading-snug">
            {description}
          </span>
        )}
      </label>
      <span className="flex shrink-0 items-center gap-3">
        {setupHref && (
          <Link href={setupHref} className="text-text text-[13px] underline-offset-2 hover:underline">
            Set up
          </Link>
        )}
        <button
          id={toggleId}
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${toggleId}-l`}
          aria-label={typeof label === "string" ? label : undefined}
          aria-describedby={description ? `${toggleId}-d` : undefined}
          disabled={off}
          onClick={() => onChange?.(!checked)}
          className={cn(
            "relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
            on ? "bg-accent border-accent" : "bg-inner border-border-strong",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "inline-block h-[18px] w-[18px] rounded-full transition-transform duration-150",
              on ? "bg-accent-ink translate-x-[18px]" : "bg-muted translate-x-[2px]",
            )}
          />
        </button>
        {name && on && <input type="hidden" name={name} value="on" />}
      </span>
    </div>
  );
}

/* ---------- FilterChips ---------- */

export type FilterChipOption = { value: string; label: string; count?: number; title?: string };

/**
 * One row of filter chips for one kind of thing (ux-rules 4.1/4.2). Selection is in the URL
 * (`?<param>=<value>`; the `defaultValue` removes the param), the selected chip looks selected
 * immediately, and the row is a tablist: arrow keys, Home and End move and select.
 * Never wraps: on narrow screens the row scrolls sideways.
 */
export function FilterChips({
  param,
  options,
  defaultValue,
  label,
  resetParams = [],
  onChange,
  className,
}: {
  /** URL search param that holds the selection. */
  param: string;
  options: FilterChipOption[];
  /** Value that means "no filter": selecting it deletes the param. Defaults to the first option. */
  defaultValue?: string;
  /** Accessible name, e.g. "Filter by status". */
  label: string;
  /** Params to drop when the filter changes (e.g. a page cursor or a selected item). */
  resetParams?: string[];
  /** Optional: also react locally (e.g. filter a client-side list without waiting for the server). */
  onChange?: (value: string) => void;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const fallback = defaultValue ?? options[0]?.value ?? "";
  const fromUrl = params.get(param) ?? fallback;
  // Shows the new chip as selected at once while the URL (and server data) catch up.
  const [value, setOptimistic] = useOptimistic(fromUrl);
  const [, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  const current = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  const select = (v: string) => {
    onChange?.(v);
    const next = new URLSearchParams(params.toString());
    if (v === fallback) next.delete(param);
    else next.set(param, v);
    for (const p of resetParams) next.delete(p);
    const qs = next.toString();
    startTransition(() => {
      setOptimistic(v);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  };

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      className={cn(
        "-mx-1 flex min-w-0 flex-nowrap gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]",
        className,
      )}
      onKeyDown={(e) => {
        const n = nextIndex(e, current, options.length);
        if (n == null) return;
        e.preventDefault();
        select(options[n].value);
        focusTab(ref.current, n);
      }}
    >
      {options.map((o, i) => {
        const selected = i === current;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            title={o.title}
            onClick={() => select(o.value)}
            className={cn(
              "rounded-inner inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 border px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150",
              selected
                ? "bg-accent-soft border-accent/50 text-text"
                : "bg-card border-border text-text-soft hover:border-border-strong hover:text-text",
            )}
          >
            {o.label}
            {o.count != null && (
              <span className={cn("num font-mono text-[11px]", selected ? "text-accent-text" : "text-muted")}>
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
