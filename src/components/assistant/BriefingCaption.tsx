"use client";
import Link from "next/link";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { SETTINGS_PARAM } from "@/lib/settings-sections";
import { cn } from "@/lib/cn";
import s from "./voice.module.css";
import type { PlayerSnapshot } from "./useBriefingPlayer";

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;

export function Dots() {
  return (
    <span className={s.dots} aria-hidden>
      <i />
      <i />
      <i />
    </span>
  );
}

export function Bars({ levels }: { levels: number[] | null }) {
  return (
    <span className={cn(s.bars, !levels && s.loop)} aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <i key={i} style={levels ? { height: `${4 + Math.round(levels[i] * 12)}px` } : undefined} />
      ))}
    </span>
  );
}

/** Caption card: state label, live text with the current sentence highlighted, time, Stop. */
export function BriefingCaption({ snap, onStop, inline }: { snap: PlayerSnapshot; onStop: () => void; inline?: boolean }) {
  if (snap.state === "idle") return null;
  const label =
    snap.state === "thinking"
      ? "Claude is preparing your briefing"
      : snap.state === "speaking"
        ? `Speaking · ${mmss(snap.elapsed)} / ${mmss(Math.max(snap.total, snap.elapsed))}${snap.cached ? " · replay" : ""}`
        : "Voice briefing";
  const color = snap.state === "thinking" ? "text-violet" : snap.state === "speaking" ? "text-ok" : "text-accent";
  const showText = snap.caption || snap.state === "error";
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center gap-3.5 rounded-[20px] border border-[#34342F] bg-[#1B1B1A] py-3 pr-3.5 pl-[18px]",
        inline ? "w-full" : "fixed top-[92px] left-1/2 z-30 w-[min(560px,calc(100%-40px))] -translate-x-1/2 shadow-[0_18px_40px_rgba(0,0,0,.45)]",
      )}
    >
      {snap.state === "thinking" && <Dots />}
      {snap.state === "speaking" && <Bars levels={snap.levels} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("lbl", color)}>{label}</span>
        {snap.state === "error" && snap.error ? (
          <span className="text-text-soft text-[13px] leading-[1.45]">
            {snap.error.message} {snap.error.link && <ErrorLink href={snap.error.link} onClick={onStop} />}
          </span>
        ) : snap.state === "thinking" ? (
          <span className="text-text-soft text-[13px] leading-[1.45]">Reading your dashboard…</span>
        ) : (
          showText && (
            <span className="text-muted line-clamp-3 text-[13px] leading-[1.45]">
              {snap.sentences.map((t, i) => (
                <span key={i} className={i === snap.current ? "text-text" : i < snap.current ? "text-faint" : undefined}>
                  {t}{" "}
                </span>
              ))}
            </span>
          )
        )}
      </span>
      <button
        type="button"
        onClick={onStop}
        className="text-text shrink-0 cursor-pointer rounded-full bg-[#2A2A28] px-3 py-1.5 text-xs hover:bg-[#34342F]"
      >
        {snap.state === "error" ? "Close" : "Stop"}
      </button>
    </div>
  );
}

/** Settings links (`/?settings=voice`) open the settings modal over the current page. */
function ErrorLink({ href, onClick }: { href: string; onClick?: () => void }) {
  const target = new URL(href, "http://x").searchParams.get(SETTINGS_PARAM);
  if (target !== null)
    return (
      <SettingsLink to={target} onClick={onClick} className="text-text underline">
        Open settings
      </SettingsLink>
    );
  return (
    <Link href={href} onClick={onClick} className="text-text underline">
      Open settings
    </Link>
  );
}
