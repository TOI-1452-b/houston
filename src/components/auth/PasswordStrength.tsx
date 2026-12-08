"use client";
import { cn } from "@/lib/cn";
import { passwordScore } from "@/lib/password-score";

const LABELS = ["Too short", "Weak", "Fair", "Good", "Strong"];

export function PasswordStrength({ value }: { value: string }) {
  const score = passwordScore(value);
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <div className="flex flex-1 gap-1" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className={cn(
              "h-1.5 flex-1 rounded-[3px] transition-colors",
              score >= i ? (score <= 1 ? "bg-accent" : score === 2 ? "bg-[#C9B77A]" : "bg-ok") : "bg-line",
            )}
          />
        ))}
      </div>
      <span className="text-muted w-[72px] text-right font-mono text-[11px]">{value ? LABELS[score] : ""}</span>
    </div>
  );
}
