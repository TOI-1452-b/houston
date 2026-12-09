"use client";
import { cn } from "@/lib/cn";
import { passwordScore } from "@/lib/password-score";

const LABELS = ["", "Weak", "Fair", "Good", "Strong"];

/** What the meter says, also before typing (VITA-152: never four empty bars without a label). */
export function strengthLabel(value: string): string {
  if (!value) return "Use at least 12 characters";
  if (value.length < 12) {
    const n = 12 - value.length;
    return `${n} more character${n === 1 ? "" : "s"}`;
  }
  if (value.length > 128) return "Too long: 128 characters at most";
  return `Strength: ${LABELS[passwordScore(value)].toLowerCase()}`;
}

export function PasswordStrength({ value }: { value: string }) {
  const score = passwordScore(value);
  const label = strengthLabel(value);
  return (
    <div className="flex items-center gap-3">
      <div className="flex w-[96px] shrink-0 gap-1" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className={cn(
              "h-1 flex-1 rounded-[2px] transition-colors",
              score >= i ? (score <= 1 ? "bg-accent" : score === 2 ? "bg-[#C9B77A]" : "bg-ok") : "bg-line",
            )}
          />
        ))}
      </div>
      <span className="text-muted text-xs" aria-live="polite">
        {label.charAt(0).toUpperCase() + label.slice(1)}
      </span>
    </div>
  );
}

/** Why a new password can't be used, or null. Same rule in setup and reset (VITA-152). */
export function passwordProblem(value: string): string | null {
  if (!value) return "Choose a password.";
  if (value.length < 12) return "Use at least 12 characters.";
  if (value.length > 128) return "Use 128 characters at most.";
  if (passwordScore(value) <= 1) return "This password is easy to guess. Make it longer or mix in numbers and symbols.";
  return null;
}
