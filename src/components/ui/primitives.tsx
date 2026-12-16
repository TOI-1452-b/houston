import Link from "next/link";
import { cn } from "@/lib/cn";

/* ---------- Card / Tile / KPI ---------- */

export function Card({
  className,
  children,
  as: As = "section",
  ...rest
}: React.HTMLAttributes<HTMLElement> & { as?: "section" | "div" | "aside" | "article" }) {
  return (
    <As
      data-card=""
      className={cn("bg-card border-border rounded-card flex min-w-0 flex-col border px-5 py-4", className)}
      {...rest}
    >
      {children}
    </As>
  );
}

/** Card header that never scrolls with the list below it. */
export function CardHeader({
  title,
  right,
  className,
  titleClassName,
}: {
  title: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  titleClassName?: string;
}) {
  return (
    <div className={cn("flex shrink-0 items-center justify-between gap-3 pb-3", className)}>
      <span className={cn("tile-title min-w-0 truncate", titleClassName)}>{title}</span>
      {right}
    </div>
  );
}

/**
 * Clickable card surface: the whole card is the link. Hover tints the panel and its edge (no lift).
 * For widget/stat content use `Tile` from `@/components/ui/tile` (tile anatomy, ux-rules 2.1),
 * which renders this surface when it has an `href`.
 */
export function TileSurface({
  href,
  className,
  children,
  ...rest
}: { href: string; className?: string; children: React.ReactNode } & Omit<
  React.ComponentProps<typeof Link>,
  "href"
>) {
  return (
    <Link
      href={href}
      data-glass=""
      className={cn(
        "bg-card border-border text-text rounded-card flex min-w-0 flex-col gap-4 border p-5 no-underline",
        "transition-[background-color,border-color] duration-150 ease-out",
        "hover:bg-card-hover hover:border-border-strong",
        className,
      )}
      {...rest}
    >
      {children}
    </Link>
  );
}

/** Stat tile. On phones it shrinks to a chip ("3 Urgent") so a stat row is one line (ux-rules 2.4). */
export function KpiCard({
  label,
  value,
  unit,
  accent,
  className,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  accent?: boolean;
  className?: string;
}) {
  return (
    <div
      data-glass=""
      className={cn(
        "rounded-card flex flex-col gap-2.5 border px-5 py-4",
        "max-sm:rounded-chip max-sm:shrink-0 max-sm:flex-row-reverse max-sm:items-baseline max-sm:justify-end max-sm:gap-1.5 max-sm:px-3 max-sm:py-1.5",
        accent ? "border-accent/40 bg-accent-soft" : "bg-card border-border",
        className,
      )}
    >
      <span className="tile-title max-sm:text-text-soft">{label}</span>
      <span className={cn("big num text-[40px] max-sm:text-[15px]", accent && "text-accent-text")}>
        {value}
        {unit && <span className="text-muted ml-1.5 font-sans text-[15px] tracking-normal max-sm:ml-0.5 max-sm:text-[13px]">{unit}</span>}
      </span>
    </div>
  );
}

/** Row of KPI cards, equal heights; one sideways-scrolling line of chips on phones. */
export function KpiRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] sm:gap-3 sm:overflow-visible sm:px-0">
      {children}
    </div>
  );
}

/** @deprecated use `Tile` from `@/components/ui/tile` (tile anatomy) or `TileSurface`. */
export const Tile = TileSurface;

/* ---------- Chips / Buttons ---------- */

type Tone = "neutral" | "accent" | "ok" | "muted";
const toneClass: Record<Tone, string> = {
  neutral: "bg-chip border-border text-text-soft",
  accent: "bg-accent-soft border-accent/45 text-accent-text",
  ok: "bg-ok-soft border-ok/40 text-ok",
  muted: "bg-inner border-line text-muted",
};

export function Chip({
  tone = "neutral",
  className,
  children,
}: {
  tone?: Tone;
  /** @deprecated kept for the API; Mission draws no status dots (the chip's text carries the state). */
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "rounded-chip inline-flex items-center gap-1.5 border px-2 py-0.5 text-[12px] leading-[1.35] font-medium whitespace-nowrap",
        toneClass[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

type PillVariant = "primary" | "outline" | "soft" | "ghost" | "danger";
const pillClass: Record<PillVariant, string> = {
  primary: "bg-accent border border-accent text-accent-ink hover:bg-accent/90",
  outline: "bg-chip border border-border text-text hover:bg-chip-hover",
  soft: "bg-chip text-text hover:bg-chip-hover",
  ghost: "text-muted hover:text-text hover:bg-card-hover",
  danger: "bg-bad-soft border border-bad/40 text-bad hover:bg-bad/15",
};

export function PillButton({
  variant = "outline",
  size = "md",
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: PillVariant; size?: "sm" | "md" }) {
  return (
    <button
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 ease-out active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0",
        size === "md" ? "h-9 px-4 text-[13px]" : "h-8 px-3 text-[12px]",
        pillClass[variant],
        className,
      )}
      {...rest}
    />
  );
}

/** A link that looks like a PillButton (navigation, not an action). */
export function PillLink({
  variant = "outline",
  size = "md",
  className,
  ...rest
}: React.ComponentProps<typeof Link> & { variant?: PillVariant; size?: "sm" | "md" }) {
  return (
    <Link
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap no-underline transition-[background-color,border-color,color,transform] duration-150 ease-out active:translate-y-px",
        size === "md" ? "h-9 px-4 text-[13px]" : "h-8 px-3 text-[12px]",
        pillClass[variant],
        className,
      )}
      {...rest}
    />
  );
}

/** Square 36px icon button (mic, gear). */
export function IconButton({ className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        "bg-card border-border hover:bg-card-hover hover:border-border-strong text-text-soft hover:text-text grid h-9 w-9 rounded-full shrink-0 cursor-pointer place-items-center border transition-colors duration-150",
        className,
      )}
      {...rest}
    />
  );
}

/* ---------- Segmented ---------- */
// Lives in ./controls (with Toggle and FilterChips); re-exported here for existing imports.
export { Segmented } from "./controls";

/* ---------- Form fields ---------- */

export const fieldClass =
  "bg-inner border border-border rounded-inner text-text placeholder:text-faint min-h-9 px-3 py-2 text-[14px] hover:border-border-strong focus:border-border-strong focus-visible:outline-none focus-visible:border-focus w-full transition-colors duration-150";

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className="lbl">{label}</span>
      {children}
      {hint && <span className="text-muted text-xs">{hint}</span>}
    </label>
  );
}

/* ---------- Score / progress ---------- */

export function ScoreBadge({ score, size = 26 }: { score: number; size?: number }) {
  const urgent = score >= 80;
  return (
    <span
      className={cn(
        "num rounded-chip grid shrink-0 place-items-center border font-mono text-[11px]",
        urgent ? "text-accent-text bg-accent-soft border-accent/45" : "bg-chip border-border text-text-soft",
      )}
      style={{ width: size, height: size }}
    >
      {score}
    </span>
  );
}

export function ProgressBar({ value, color, className }: { value: number; color?: string; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <span
      className={cn("bg-line block h-1 flex-1 overflow-hidden rounded-full", className)}
      role="progressbar"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className="bg-text-soft block h-1" style={{ width: `${v}%`, background: color }} />
    </span>
  );
}

export function EmptyState({
  text,
  action,
  className,
}: {
  text: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("text-muted flex flex-1 flex-col items-start justify-center gap-3 py-6 text-sm", className)}>
      <span>{text}</span>
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span className={cn("bg-inner rounded-inner block animate-pulse", className)} />;
}
