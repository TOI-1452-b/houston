import { cn } from "@/lib/cn";

/** Centered card for login, password reset and setup. Same header height and mark as the app shell. */
export function AuthFrame({
  children,
  wide,
  aside,
}: {
  children: React.ReactNode;
  wide?: boolean;
  aside?: React.ReactNode;
}) {
  return (
    <div className="bg-ground text-text flex h-dvh flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#1C1C1B] px-[clamp(20px,5vw,64px)] py-5">
        <div className="flex items-center gap-3">
          <span className="bg-text text-ground grid h-8 w-8 place-items-center rounded-[10px] font-mono text-[11px] font-medium">
            CC
          </span>
          <span className="text-[15px] font-medium">Command Center</span>
        </div>
        {aside}
      </header>
      <div id="content" className="min-h-0 flex-1 overflow-y-auto">
        <main
          className={cn(
            "mx-auto flex w-full flex-col gap-6 px-[clamp(20px,5vw,64px)] pt-[clamp(32px,8vh,96px)] pb-20",
            wide ? "max-w-[640px]" : "max-w-[440px]",
          )}
        >
          {children}
        </main>
      </div>
    </div>
  );
}

export function Notice({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "ok"; children: React.ReactNode }) {
  return (
    <div
      role={tone === "accent" ? "alert" : "status"}
      className={cn(
        "rounded-[14px] border px-4 py-3 text-[13px] leading-relaxed",
        tone === "accent" && "text-accent border-[rgba(240,138,110,.28)] bg-[rgba(240,138,110,.08)]",
        tone === "ok" && "text-ok border-[rgba(141,184,169,.28)] bg-[rgba(141,184,169,.08)]",
        tone === "neutral" && "bg-inner border-border text-text-soft",
      )}
    >
      {children}
    </div>
  );
}
