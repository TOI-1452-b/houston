"use client";
// Key caps for shortcuts: one cap per modifier and key, a small gap between the steps of a sequence
// ("⇧ M  N"). The darker bottom edge makes them read as physical keys at 11 px.
import { cn } from "@/lib/cn";
import { shortcutLabel, stepCaps, type Step } from "@/lib/shortcuts/keys";
import { useApple } from "@/components/shortcuts/store";

export function KeyCap({ children, tone = "muted", size = "sm", className }: { children: React.ReactNode; tone?: "muted" | "bright"; size?: "sm" | "md"; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-grid shrink-0 place-items-center border border-b-2 font-mono leading-none transition-colors duration-100",
        size === "sm" ? "h-[20px] min-w-[20px] rounded-[6px] px-[5px] text-[11px]" : "h-[30px] min-w-[30px] rounded-[9px] px-2 text-[14px]",
        tone === "bright" ? "border-[#3E3E39] border-b-[#2A2A26] bg-[#2A2A27] text-text" : "border-border-strong border-b-[#1A1A18] bg-chip text-muted",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** A whole shortcut. Screen readers get "Shift M, then N" instead of the symbols. */
export function Keys({ keys, tone, size = "sm", className }: { keys: Step[]; tone?: "muted" | "bright"; size?: "sm" | "md"; className?: string }) {
  const apple = useApple();
  return (
    <span className={cn("inline-flex shrink-0 items-center", size === "sm" ? "gap-[7px]" : "gap-3", className)}>
      <span className="sr-only">{shortcutLabel(keys, apple)}</span>
      {keys.map((s, i) => (
        <span key={i} aria-hidden className={cn("inline-flex items-center", size === "sm" ? "gap-[3px]" : "gap-1.5")}>
          {stepCaps(s, apple).map((c, j) => (
            <KeyCap key={j} tone={tone} size={size}>
              {c}
            </KeyCap>
          ))}
        </span>
      ))}
    </span>
  );
}
