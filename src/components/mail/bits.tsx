import { cn } from "@/lib/cn";
import { initialsOf } from "./format";

/* Small presentational pieces shared by the mail views (design: Mail*.dc.html). */

export function Avatar({
  name,
  color,
  size = 32,
  accountColor,
  className,
}: {
  name: string;
  color: string;
  size?: number;
  accountColor?: string;
  className?: string;
}) {
  return (
    <span
      className={cn("text-text relative grid shrink-0 place-items-center rounded-full", className)}
      style={{ width: size, height: size, background: color, fontSize: size >= 36 ? 13 : 11 }}
      aria-hidden="true"
    >
      {initialsOf(name)}
      {accountColor && (
        <span
          className="border-card absolute -right-px -bottom-px h-2.5 w-2.5 rounded-full border-2"
          style={{ background: accountColor }}
        />
      )}
    </span>
  );
}

export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: color }}
      aria-hidden="true"
    />
  );
}

/** Small tag (Receipt, Newsletter, an AI box name). Sans, sentence case. */
export function Tag({ children, ai, className }: { children: React.ReactNode; ai?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-px text-[11px] whitespace-nowrap",
        ai ? "text-accent bg-[rgba(240,138,110,.14)]" : "bg-line text-[#C9C6BE]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Filter pill (Unread, To me, …). Active = filled light. */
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
        "cursor-pointer rounded-full border px-3 py-[5px] text-xs whitespace-nowrap transition-colors duration-150",
        active ? "border-text bg-text text-ground" : "border-[#2E2E2B] text-[#C9C6BE] hover:bg-inner hover:text-text",
        className,
      )}
      {...rest}
    />
  );
}

/** Soft rounded button from the mail design (.btn). */
export function SoftButton({
  primary,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-[7px] text-[13px] whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        primary ? "bg-text text-ground font-medium hover:bg-white" : "bg-chip text-text hover:bg-[#2A2A28]",
        className,
      )}
      {...rest}
    />
  );
}

export const selectClass =
  "bg-ground border border-[#2E2E2B] rounded-full text-[#C9C6BE] px-2.5 py-1 text-xs outline-none focus:border-border-strong cursor-pointer";
