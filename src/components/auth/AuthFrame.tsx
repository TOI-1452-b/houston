import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { cn } from "@/lib/cn";
import { Ambient } from "@/components/shell/Ambient";

/**
 * Frame for sign-in, password reset and setup (VITA-152). Same one-row header and page edge as the
 * app shell (ux-rules 1.1): content starts at the edge and stops early on the right.
 * `aside` (setup) adds a narrow side column from `lg` that drops below the main column on phones.
 */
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
    <div className="bg-ground text-text relative isolate flex h-dvh flex-col overflow-hidden">
      <Ambient />
      <a
        href="#content"
        className="bg-accent text-accent-ink sr-only z-30 rounded-full px-4 py-2 text-[13px] font-medium no-underline focus:not-sr-only focus:absolute focus:top-4 focus:left-4"
      >
        Skip to content
      </a>
      <header className="px-edge bg-card border-line relative z-20 flex h-16 shrink-0 items-center gap-3 border-b">
        <span
          className="bg-text text-ground rounded-inner grid h-8 w-8 shrink-0 place-items-center text-[12px] font-medium tracking-[-0.01em]"
          aria-hidden
        >
          CC
        </span>
        <span className="text-[15px] font-medium tracking-[-0.01em]" translate="no">
          Command Center
        </span>
      </header>
      <div id="content" tabIndex={-1} className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none">
        <main
          className={cn(
            "px-edge grid w-full gap-10 pt-10 pb-16",
            aside ? "lg:grid-cols-[minmax(0,640px)_minmax(0,280px)]" : "",
          )}
        >
          <div className={cn("flex min-w-0 flex-col gap-6", wide ? "max-w-[640px]" : "max-w-[400px]")}>{children}</div>
          {/* lg: top lines up with the step card (title + summary + step bar above it). */}
          {aside && <aside className="flex min-w-0 flex-col gap-4 lg:pt-[129px]">{aside}</aside>}
        </main>
      </div>
    </div>
  );
}

/** The one `<h1>` of an auth screen, same type as `PageTitle` in the app (ux-rules 1.3). */
export function AuthTitle({ title, summary }: { title: string; summary?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="font-display m-0 text-[28px] leading-8 font-medium tracking-[-0.03em] text-balance md:text-[32px] md:leading-9">
        {title}
      </h1>
      {summary && <p className="text-muted m-0 text-[14px] leading-snug text-pretty">{summary}</p>}
    </div>
  );
}

type NoticeTone = "neutral" | "ok" | "error";

/**
 * One-line or short message box. `error` is announced right away (role=alert) and is the only red
 * one; normal states (first start, setup login) are neutral (VITA-152).
 */
export function Notice({
  tone = "neutral",
  title,
  children,
  className,
}: {
  tone?: NoticeTone | "accent";
  title?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  const t: NoticeTone = tone === "accent" ? "error" : tone;
  const Icon = t === "error" ? CircleAlert : t === "ok" ? CircleCheck : Info;
  return (
    <div
      role={t === "error" ? "alert" : "status"}
      className={cn(
        "rounded-inner flex gap-3 border px-4 py-3 text-[13px] leading-relaxed",
        t === "error" && "bg-bad-soft border-bad/40",
        t === "ok" && "bg-ok-soft border-ok/40",
        t === "neutral" && "bg-inner border-border",
        className,
      )}
    >
      <Icon
        size={16}
        aria-hidden
        className={cn("mt-[3px] shrink-0", t === "error" ? "text-bad" : t === "ok" ? "text-ok" : "text-muted")}
      />
      <div className="text-text-soft flex min-w-0 flex-col gap-1 break-words">
        {title && <p className="text-text m-0 font-medium">{title}</p>}
        {children && <div className="m-0 whitespace-pre-line">{children}</div>}
      </div>
    </div>
  );
}
