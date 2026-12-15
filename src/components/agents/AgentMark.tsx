// Agent identity (VITA-154 teams): a small square monogram. Square, not round, so an agent never
// reads as a person's avatar. The tint is picked from the theme's accent colours by name, so the
// same agent keeps its colour on the board, in pickers and in the roster.
import { cn } from "@/lib/cn";
import type { Availability } from "@/server/agents/team";

const TINTS = ["--color-blue", "--color-violet", "--color-ok", "--color-accent", "--color-text-soft"] as const;

function tintFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
}

export function AgentMark({ name, size = 24, className, dim }: { name: string; size?: number; className?: string; dim?: boolean }) {
  const v = `var(${tintFor(name)})`;
  const letter = (name.replace(/[^a-z0-9]/gi, "")[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden
      className={cn("inline-grid shrink-0 place-items-center font-semibold select-none", dim && "opacity-50", className)}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size / 4),
        fontSize: Math.max(9, Math.round(size * 0.46)),
        color: v,
        background: `color-mix(in srgb, ${v} 16%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${v} 28%, transparent)`,
      }}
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

/** Availability as a dot and a word; the reason is the tooltip and the accessible description. */
export function AvailabilityLabel({ availability, reason, className }: { availability: Availability; reason?: string | null; className?: string }) {
  const a = AVAILABILITY[availability];
  return (
    <span
      title={reason ?? undefined}
      className={cn(
        "inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap",
        a.tone === "ok" ? "text-ok" : a.tone === "accent" ? "text-accent" : "text-muted",
        className,
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {a.label}
    </span>
  );
}
