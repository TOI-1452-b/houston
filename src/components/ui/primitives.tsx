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
      className={cn(
        "bg-card border-border flex min-w-0 flex-col rounded-[24px] border px-7 py-6",
        className,
      )}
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
 * Clickable card surface: the whole card is the link. Hover lifts 2px and lightens.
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
      className={cn(
        "bg-card border-border text-text flex min-w-0 flex-col gap-5 rounded-[24px] border p-7 no-underline",
        "transition-[background,border-color,transform] duration-200 ease-out",
        "hover:bg-card-hover hover:border-border-strong hover:-translate-y-0.5",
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
      className={cn(
        "flex flex-col gap-2.5 rounded-[20px] border px-6 py-[22px]",
        "max-sm:shrink-0 max-sm:flex-row-reverse max-sm:items-baseline max-sm:justify-end max-sm:gap-1.5 max-sm:rounded-full max-sm:px-3.5 max-sm:py-1.5",
        accent ? "border-[rgba(229,96,63,.28)] bg-[rgba(229,96,63,.08)]" : "bg-card border-border",
        className,
      )}
    >
      <span className="tile-title max-sm:text-text-soft max-sm:font-sans max-sm:text-[13px] max-sm:tracking-normal max-sm:normal-case">{label}</span>
      <span className={cn("big num text-[44px] max-sm:text-[15px] max-sm:font-medium", accent && "text-accent")}>
        {value}
        {unit && <span className="text-muted ml-1.5 text-lg max-sm:ml-0.5 max-sm:text-[13px]">{unit}</span>}
      </span>
    </div>
  );
}

/** Row of KPI cards, equal heights; one sideways-scrolling line of chips on phones. */
export function KpiRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] sm:gap-4 sm:overflow-visible sm:px-0">
      {children}
    </div>
  );
}

/** @deprecated use `Tile` from `@/components/ui/tile` (tile anatomy) or `TileSurface`. */
export const Tile = TileSurface;

/* ---------- Chips / Buttons ---------- */

type Tone = "neutral" | "accent" | "ok" | "muted";
const toneClass: Record<Tone, string> = {
  neutral: "bg-chip text-[#C9C6BE]",
  accent: "bg-[rgba(240,138,110,.14)] text-accent",
  ok: "bg-[rgba(141,184,169,.12)] text-ok",
  muted: "bg-inner text-muted",
};

export function Chip({
  tone = "neutral",
  dot,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] leading-[1.35] whitespace-nowrap",
        toneClass[tone],
        className,
      )}
    >
      {dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

type PillVariant = "primary" | "outline" | "soft" | "ghost" | "danger";
const pillClass: Record<PillVariant, string> = {
  primary: "bg-text text-ground hover:bg-white",
  outline: "border border-line text-text hover:bg-inner",
  soft: "bg-chip text-text hover:bg-[#2A2A28]",
  ghost: "text-muted hover:text-text hover:bg-inner",
  danger: "bg-[rgba(240,138,110,.14)] text-accent hover:bg-[rgba(240,138,110,.22)]",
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
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        size === "md" ? "h-10 px-[18px] text-[13px]" : "h-8 px-3 text-[12px]",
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
        "inline-flex items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap no-underline transition-colors duration-150",
        size === "md" ? "h-10 px-[18px] text-[13px]" : "h-8 px-3 text-[12px]",
        pillClass[variant],
        className,
      )}
      {...rest}
    />
  );
}

/** Round 40px icon button (mic, gear). */
export function IconButton({ className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        "bg-card border-border hover:bg-inner hover:border-border-strong grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full border transition-colors duration-200",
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
  "bg-card border border-line rounded-xl text-text px-3.5 py-2.5 text-[14px] focus:border-border-strong focus-visible:outline-none focus-visible:border-accent w-full";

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
        "num grid shrink-0 place-items-center rounded-full font-mono text-[11px]",
        urgent ? "text-accent bg-[rgba(240,138,110,.16)]" : "bg-chip text-text-soft",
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
      className={cn("bg-line block h-1.5 flex-1 rounded-[3px]", className)}
      role="progressbar"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className="block h-1.5 rounded-[3px]" style={{ width: `${v}%`, background: color ?? "#EDEBE6" }} />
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
  return <span className={cn("bg-inner block animate-pulse rounded-[14px]", className)} />;
}
