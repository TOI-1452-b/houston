"use client";
// Owned by milestone "6 · Assistant & MCP" (VITA-139 voice briefing). Mic next to the search
// field: idle → thinking (rotating ring, dots) → speaking (equalizer, pulse). V toggles, Esc stops.
import { useEffect } from "react";
import { Mic } from "lucide-react";
import { IconButton } from "@/components/ui/primitives";
import { BriefingCaption, Bars, Dots } from "@/components/assistant/BriefingCaption";
import { useBriefingPlayer } from "@/components/assistant/useBriefingPlayer";
import s from "@/components/assistant/voice.module.css";
import { cn } from "@/lib/cn";

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export function VoiceButton() {
  const { snap, start, stop } = useBriefingPlayer();
  const active = snap.state !== "idle";
  const toggle = () => (active ? stop() : void start());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && active) {
        stop();
        return;
      }
      if ((e.key === "v" || e.key === "V") && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target)) {
        if (document.querySelector("[role=dialog]")) return; // ⌘K palette or a modal is open
        e.preventDefault();
        if (active) stop();
        else void start();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, start, stop]);

  const label = active ? "Stop voice briefing" : "Voice briefing: read me what matters now (V)";
  return (
    <>
      <IconButton
        aria-label={label}
        title={label}
        aria-pressed={active}
        onClick={toggle}
        className={cn(s.mic, snap.state === "thinking" && s.thinking, snap.state === "speaking" && s.speaking, snap.state === "error" && s.errored)}
      >
        <span className={s.ring} aria-hidden />
        {snap.state === "thinking" ? <Dots /> : snap.state === "speaking" ? <Bars levels={snap.levels} /> : <Mic size={17} className="text-[#C9C6BE]" aria-hidden />}
      </IconButton>
      <BriefingCaption snap={snap} onStop={stop} />
    </>
  );
}
