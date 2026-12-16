// Agent identity (VITA-154 teams): a small square monogram. Square, not round, so an agent never
// reads as a person's avatar. Agents are the machine, so every mark is cool blue (Mission theme);
// the letter tells them apart.
import { cn } from "@/lib/cn";
import type { Availability } from "@/server/agents/team";

export function AgentMark({ name, size = 24, className, dim }: { name: string; size?: number; className?: string; dim?: boolean }) {
  const letter = (name.replace(/[^a-z0-9]/gi, "")[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "bg-blue-soft text-blue border-blue/30 inline-grid shrink-0 place-items-center border font-medium select-none",
        dim && "opacity-50",
        className,
      )}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), fontSize: Math.max(9, Math.round(size * 0.46)) }}
    >
      {letter}
    </span>
  );
}

export const AVAILABILITY: Record<Availability, { label: string; tone: "ok" | "muted" | "accent" }> = {
  served: { label: "Ready", tone: "ok" },
  no_key: { label: "No key", tone: "muted" },
  parked: { label: "Parked", tone: "muted" },
  unverified: { label: "Unverified", tone: "muted" },
  key_rejected: { label: "Key rejected", tone: "accent" },
  not_served: { label: "Not served", tone: "muted" },
  unreachable: { label: "Unreachable", tone: "accent" },
  missing: { label: "Not on Hermes", tone: "accent" },
  unknown: { label: "Unknown", tone: "muted" },
};

/** Availability as a word (no status dot); the reason is the tooltip and the accessible description. */
export function AvailabilityLabel({ availability, reason, className }: { availability: Availability; reason?: string | null; className?: string }) {
  const a = AVAILABILITY[availability];
  return (
    <span
      title={reason ?? undefined}
      className={cn(
        "inline-flex items-center text-[12px] whitespace-nowrap",
        a.tone === "ok" ? "text-ok" : a.tone === "accent" ? "text-accent-text" : "text-muted",
        className,
      )}
    >
      {a.label}
    </span>
  );
}
