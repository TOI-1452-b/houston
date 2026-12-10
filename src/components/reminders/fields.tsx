"use client";
// Small building blocks for the reminder editor. They follow the task panel (src/components/projects/
// DetailPanel.tsx) so both editors feel the same: label column on the left, quiet values on the
// right that only show a box on hover/focus, native pickers behind formatted text.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/cn";

/** Quiet inline control: no box at rest, a soft fill on hover, accent ring for the keyboard. */
export const quiet =
  "rounded-lg px-2 h-8 text-[13px] bg-transparent hover:bg-chip transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent";

/** Bordered field for free text and small numbers. */
export const box =
  "[&_option]:bg-card [&_option]:text-text bg-ground border border-line rounded-xl text-text px-3 py-2 text-[13px] outline-none focus:border-border-strong focus-visible:border-accent min-w-0";

/** Small number box used inside sentences ("every [15] minutes"). */
export const numBox = cn(box, "num h-8 w-14 px-2 py-0 text-center");

/** One row of the property list: label left (fixed column), control right. */
export function Prop({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const Lbl = htmlFor ? "label" : "span";
  return (
    <div className={cn("grid min-h-8 grid-cols-[68px_minmax(0,1fr)] items-start gap-2 sm:grid-cols-[84px_minmax(0,1fr)]", className)}>
      <Lbl htmlFor={htmlFor} className="text-muted text-[13px] leading-8">
        {label}
      </Lbl>
      <div className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1">{children}</div>
    </div>
  );
}

/** Small section heading inside the editor (sentence case, ux-rules 3.1). */
export function SectionTitle({ children, id, aside }: { children: React.ReactNode; id?: string; aside?: React.ReactNode }) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-3">
      <h3 id={id} className="text-muted text-[12px] font-medium">
        {children}
      </h3>
      {aside}
    </div>
  );
}

/** Native select (keyboard + phone pickers for free) dressed as a quiet value. */
export function QuietSelect({
  id,
  label,
  value,
  onChange,
  disabled,
  className,
  children,
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("group relative inline-flex max-w-full min-w-0 items-center", className)}>
      <select
        id={id}
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(quiet, "text-text max-w-full min-w-0 appearance-none truncate pr-7 pl-2 [&_option]:bg-card [&_option]:text-text")}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        size={14}
        className="text-faint pointer-events-none absolute right-2 opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      />
    </span>
  );
}

type PickKind = "date" | "time" | "datetime-local";

/**
 * Date/time value shown as formatted text with the native picker behind it (same as the task
 * panel). Browsers without `showPicker()` for this type get a visible input instead.
 */
export function PickValue({
  kind,
  value,
  text,
  empty,
  label,
  onPick,
  tone,
  min,
}: {
  kind: PickKind;
  /** Value in the input's own format ("2026-12-10", "14:30"); "" when unset. */
  value: string;
  text: string;
  empty: string;
  label: string;
  onPick: (v: string) => void;
  tone?: "accent";
  min?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [manual, setManual] = useState(false);

  if (manual)
    return (
      <input
        ref={(el) => el?.focus()}
        type={kind}
        defaultValue={value}
        min={min}
        aria-label={label}
        onBlur={(e) => {
          setManual(false);
          if (e.target.value && e.target.value !== value) onPick(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setManual(false);
          }
        }}
        className={cn(box, "num h-8 w-auto py-0")}
      />
    );

  return (
    <span className="relative inline-flex min-w-0">
      <button
        type="button"
        aria-label={value ? `${label}, ${text}` : empty}
        onClick={() => {
          const el = ref.current;
          try {
            if (!el || typeof el.showPicker !== "function") throw new Error("no picker");
            el.showPicker();
          } catch {
            setManual(true);
          }
        }}
        className={cn(
          quiet,
          "num inline-flex items-center truncate",
          tone === "accent" ? "text-accent" : value ? "text-text" : "text-muted",
        )}
      >
        {value ? text : empty}
      </button>
      {/* Anchor for the native picker: invisible, not focusable, sits under the button. */}
      <input
        ref={ref}
        type={kind}
        tabIndex={-1}
        aria-hidden
        value={value}
        min={min}
        onChange={(e) => e.target.value && e.target.value !== value && onPick(e.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
      />
    </span>
  );
}

/** Pressable chip for a multi-choice (channels, weekdays). Selected = filled. */
export function ChoiceChip({
  on,
  onClick,
  children,
  label,
  title,
  disabled,
  className,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  label?: string;
  title?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50",
        on
          ? "bg-text text-ground border-transparent"
          : "border-line text-text-soft hover:border-border-strong hover:text-text bg-transparent",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Removable value chip ("10 min before ×"). */
export function ValueChip({
  children,
  onRemove,
  removeLabel,
}: {
  children: React.ReactNode;
  onRemove?: () => void;
  removeLabel: string;
}) {
  return (
    <span className="bg-chip text-text inline-flex h-8 items-center gap-0.5 rounded-full pr-1 pl-3 text-[13px] whitespace-nowrap">
      {children}
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          title={removeLabel}
          onClick={onRemove}
          className="text-muted hover:text-text hover:bg-inner grid size-6 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={13} aria-hidden />
        </button>
      ) : (
        <span className="w-2" aria-hidden />
      )}
    </span>
  );
}

/** Collapsible block: a quiet button with a chevron and an optional one-line summary. */
export function Disclosure({
  title,
  summary,
  open,
  onToggle,
  children,
  id,
}: {
  title: string;
  summary?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <section className="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="group -mx-2 flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-left focus-visible:outline-2 focus-visible:outline-accent"
      >
        <ChevronRight
          size={14}
          aria-hidden
          className={cn("text-faint shrink-0 transition-transform duration-150", open && "rotate-90")}
        />
        <span className="text-muted group-hover:text-text text-[12px] font-medium">{title}</span>
        {/* The space keeps the accessible name readable ("Delivery log 3 entries"); flex hides it. */}
        {!open && summary && " "}
        {!open && summary && <span className="text-faint min-w-0 truncate text-[12px]">{summary}</span>}
      </button>
      {open && (
        <div id={id} className="flex flex-col gap-3">
          {children}
        </div>
      )}
    </section>
  );
}

/** Textarea that grows with its content (title, message). */
export function AutoTextarea({
  value,
  onChange,
  className,
  onEnter,
  ...rest
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value"> & {
  value: string;
  onChange: (v: string) => void;
  /** Enter (without Shift) blurs instead of adding a line, e.g. for titles. */
  onEnter?: "blur";
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(fit, [value]);
  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(onEnter ? e.target.value.replace(/\s*\n\s*/g, " ") : e.target.value)}
      onKeyDown={(e) => {
        if (onEnter === "blur" && e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={cn("resize-none overflow-hidden", className)}
      {...rest}
    />
  );
}
