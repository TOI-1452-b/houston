import { cn } from "@/lib/cn";
import { initialsOf } from "./format";

/* Small presentational pieces shared by the mail views (design: Mail*.dc.html, Mission theme). */

/**
 * Initials avatar. Mission draws it as a neutral chip (the hashed avatar colour is decoration, not data,
 * and a dark fill fails contrast in light mode); the account colour stays as a small square swatch.
 */
export function Avatar({
  name,
  size = 32,
  accountColor,
  className,
}: {
  name: string;
  /** Kept for the API; the Mission avatar is neutral. */
  color?: string;
  size?: number;
  accountColor?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "bg-chip border-border text-text-soft relative grid shrink-0 place-items-center rounded-full border font-medium",
        className,
      )}
      style={{ width: size, height: size, fontSize: size >= 36 ? 13 : 11 }}
      aria-hidden="true"
    >
      {initialsOf(name)}
      {accountColor && (
        <span
          className="outline-card absolute -right-px -bottom-px h-2 w-2 rounded-xs outline-2"
          style={{ background: accountColor }}
        />
      )}
    </span>
  );
}

/** Data colour swatch (an account's colour): a small square, never text colour. */
export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      className="inline-block shrink-0 rounded-xs"
      style={{ width: size, height: size, background: color }}
      aria-hidden="true"
    />
  );
}

/** Small tag (Receipt, Newsletter, an AI box name): 4px chip, 1px edge tinted by meaning (AI = the machine). */
export function Tag({ children, ai, className }: { children: React.ReactNode; ai?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "rounded-chip inline-flex items-center border px-1.5 py-px text-[11px] leading-[1.35] font-medium whitespace-nowrap",
        ai ? "bg-blue-soft border-blue/40 text-blue" : "bg-chip border-border text-text-soft",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Filter toggle (Unread, To me, …). Pressed = amber tint (your selection). */
export function Pill({
  active,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "rounded-inner inline-flex h-7 shrink-0 cursor-pointer items-center border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-150",
        active
          ? "bg-accent-soft border-accent/50 text-text"
          : "bg-card border-border text-text-soft hover:border-border-strong hover:text-text",
        className,
      )}
      {...rest}
    />
  );
}

/** Button used inside the mail views; same look as `PillButton` (primary = amber, else soft). */
export function SoftButton({
  primary,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "rounded-inner inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 border px-3 text-[13px] font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 ease-out active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0",
        primary
          ? "bg-accent border-accent text-accent-ink hover:bg-accent/90"
          : "bg-chip text-text hover:bg-chip-hover border-transparent",
        className,
      )}
      {...rest}
    />
  );
}

export const selectClass =
  "bg-inner border border-border rounded-inner text-text-soft h-8 px-2.5 text-[12px] hover:border-border-strong focus:border-border-strong cursor-pointer transition-colors duration-150";
