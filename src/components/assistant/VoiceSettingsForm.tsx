"use client";
// Settings › Voice briefing (VITA-139).
import { useEffect, useMemo, useState } from "react";
import { Card, Chip, PillButton, PillLink, Segmented, fieldClass } from "@/components/ui/primitives";
import { ScrollArea } from "@/components/ui/layout";
import { cn } from "@/lib/cn";
import { saveBriefingSettingsAction, saveElevenLabsKeyAction } from "@/server/assistant/actions";
import { DEFAULT_PROMPT, PROMPT_VARIABLES, type BriefingSettings } from "@/server/assistant/briefing/settings-core";
import { useSectionSave } from "@/components/settings/save-context";
import { BriefingCaption } from "./BriefingCaption";
import { useBriefingPlayer } from "./useBriefingPlayer";

type Cat = { id: keyof BriefingSettings["categories"]; label: string; desc: string; on: boolean; available: boolean };
type Recent = { id: number; at: string; text: string; model: string; engine: string; durationSec: number | null; costUsd: number | null; categories: string[] };

export function VoiceSettingsForm({
  initial,
  categories,
  elevenKeySet,
  anthropicKeySet,
  recent,
}: {
  initial: BriefingSettings;
  categories: Cat[];
  elevenKeySet: boolean;
  anthropicKeySet: boolean;
  recent: Recent[];
}) {
  const [saved, setSaved] = useState(initial);
  const [s, setS] = useState(initial);
  const [key, setKey] = useState("");
  const [keySet, setKeySet] = useState(elevenKeySet);
  const [msg, setMsg] = useState<string | null>(null);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[] | null>(null);
  const [eleven, setEleven] = useState<{ voices: { id: string; name: string }[]; error: string | null } | null>(null);
  const { snap, start: play, stop } = useBriefingPlayer();
  const dirty = useMemo(() => JSON.stringify(s) !== JSON.stringify(saved) || key !== "", [s, saved, key]);

  // Browser voices load asynchronously (voiceschanged).
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const load = () => setBrowserVoices(window.speechSynthesis.getVoices());
    const t = window.setTimeout(load, 0);
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => {
      window.clearTimeout(t);
      window.speechSynthesis.removeEventListener("voiceschanged", load);
    };
  }, []);

  // ElevenLabs voices once the engine is selected and a key is set.
  useEffect(() => {
    if (s.engine !== "elevenlabs" || !keySet || eleven) return;
    let cancelled = false;
    fetch("/api/voice/voices")
      .then((r) => r.json())
      .then((j: { voices: { id: string; name: string }[]; error?: string }) => !cancelled && setEleven({ voices: j.voices, error: j.error ?? null }))
      .catch(() => !cancelled && setEleven({ voices: [], error: "Couldn't load ElevenLabs voices." }));
    return () => {
      cancelled = true;
    };
  }, [s.engine, keySet, eleven]);

  let voices: { id: string; name: string }[] = [];
  let voiceNote: string | null = null;
  if (s.engine === "browser") {
    if (browserVoices === null) voiceNote = typeof window !== "undefined" && !("speechSynthesis" in window) ? "This browser has no speech voices." : null;
    else {
      voices = browserVoices.filter((v) => v.lang.toLowerCase().startsWith(s.language)).map((v) => ({ id: v.name, name: `${v.name} (${v.lang})` }));
      if (!voices.length) voiceNote = `No ${s.language === "de" ? "German" : "English"} voice found in this browser.`;
    }
  } else if (!keySet) voiceNote = "Add an ElevenLabs key and save to pick a voice.";
  else {
    voices = eleven?.voices ?? [];
    voiceNote = eleven?.error ?? (eleven ? null : "Loading voices…");
  }

  // Saved by the page-level "Save changes" pill (VITA-113).
  useSectionSave("voice", dirty, async () => {
    if (key !== "") {
      const r = await saveElevenLabsKeyAction(key);
      if (!r.ok) {
        setMsg(r.error);
        return r.error;
      }
      setKeySet(key.trim() !== "");
      setKey("");
    }
    const r = await saveBriefingSettingsAction(s);
    if (!r.ok || !r.data) return "Saving the voice briefing failed";
    setSaved(r.data);
    setS(r.data);
    setMsg(null);
  });

  const toggleCat = (c: Cat) => c.available && setS({ ...s, categories: { ...s.categories, [c.id]: !s.categories[c.id] } });

  return (
    <Card aria-label="Voice briefing" className="gap-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="lbl text-text">Voice briefing</span>
        <span className="flex items-center gap-2">
          <span className="text-muted font-mono text-[11px]">microphone next to the search bar · V</span>
          <PillButton
            size="sm"
            variant="soft"
            type="button"
            onClick={() => (snap.state === "idle" ? void play({ preview: true, settings: s }) : stop())}
          >
            {snap.state === "idle" ? "▶ Preview" : "Stop"}
          </PillButton>
        </span>
      </div>
      {!anthropicKeySet && (
        <span className="text-accent text-xs">
          Needs the Anthropic API key (Settings › Email & API keys). Claude writes the briefing; your browser or ElevenLabs reads it.
        </span>
      )}
      <BriefingCaption snap={snap} onStop={stop} inline />

      <div className="flex flex-col gap-1.5">
        <span className="lbl flex justify-between gap-3">
          Summary prompt <span className="tracking-normal normal-case">Sent to Claude with the data of the categories below</span>
        </span>
        <textarea
          rows={6}
          value={s.prompt}
          onChange={(e) => setS({ ...s, prompt: e.target.value })}
          className="bg-ground border-line text-text focus:border-border-strong resize-y rounded-xl border px-3.5 py-3 text-sm leading-[1.55] outline-none"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted py-1 font-mono text-[11px]">Insert:</span>
          {PROMPT_VARIABLES.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setS({ ...s, prompt: `${s.prompt.trimEnd()} ${v}` })}
              className="bg-chip cursor-pointer rounded-full px-2.5 py-1 font-mono text-[11px] text-[#C9C6BE] hover:bg-[#2A2A28]"
            >
              {v}
            </button>
          ))}
          <PillButton size="sm" variant="ghost" type="button" className="ml-auto" onClick={() => setS({ ...s, prompt: DEFAULT_PROMPT })}>
            Reset to default
          </PillButton>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="lbl flex justify-between gap-3">
          Categories <span className="tracking-normal normal-case">Only widgets on your dashboard can be used</span>
        </span>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
          {categories.map((c) => {
            const on = s.categories[c.id];
            return (
              <button
                key={c.id}
                type="button"
                role="switch"
                aria-checked={c.available && on}
                aria-disabled={!c.available}
                title={c.available ? c.desc : "Not on dashboard: add the widget in Edit dashboard to use it."}
                onClick={() => toggleCat(c)}
                className={cn(
                  "flex items-center gap-3 rounded-2xl px-3.5 py-3 text-left",
                  c.available ? "cursor-pointer bg-[#1C1C1B] hover:bg-[#222220]" : "cursor-not-allowed border border-dashed border-[#2A2A28]",
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("text-sm", c.available ? "text-text" : "text-faint")}>{c.label}</span>
                  <span className={cn("text-xs", c.available ? "text-muted" : "text-faint")}>{c.available ? c.desc : "Not on dashboard"}</span>
                </span>
                <span className={cn("relative h-5 w-[34px] shrink-0 rounded-[10px]", c.available && on ? "bg-ok" : "bg-[#2A2A28]")}>
                  <span
                    className={cn(
                      "absolute top-[3px] h-3.5 w-3.5 rounded-full transition-[left] duration-150",
                      c.available && on ? "bg-ground left-[17px]" : "left-[3px] bg-[#6E6D68]",
                    )}
                  />
                </span>
              </button>
            );
          })}
        </div>
        <span className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-faint text-xs">Greyed out: the widget is not on your dashboard. Add it in Edit dashboard to include it here.</span>
          <PillLink href="/?edit=1" size="sm" variant="soft" className="shrink-0">
            Edit dashboard
          </PillLink>
        </span>
      </div>

      <div className="flex flex-wrap gap-3.5">
        <div className="flex flex-[2_1_300px] flex-col gap-1.5">
          <span className="lbl">Voice engine</span>
          <Segmented
            value={s.engine}
            onChange={(engine) => setS({ ...s, engine, voice: "" })}
            options={[
              { value: "browser", label: "Browser voice (free)" },
              { value: "elevenlabs", label: "ElevenLabs" },
            ]}
          />
          <span className="text-muted text-xs">
            {s.engine === "elevenlabs"
              ? "Natural voices, needs an ElevenLabs key; billed by ElevenLabs per character."
              : "Uses the voices built into your browser and OS. No key, no cost."}
          </span>
        </div>
        {s.engine === "elevenlabs" && (
          <label className="flex flex-[1_1_240px] flex-col gap-1.5">
            <span className="lbl flex items-center gap-2">
              ElevenLabs API key <Chip tone={keySet ? "ok" : "muted"}>{keySet ? "set" : "not set"}</Chip>
            </span>
            <input
              type="password"
              autoComplete="off"
              placeholder={keySet ? "•••••••••••• (type to replace)" : "sk_…"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className={fieldClass}
            />
          </label>
        )}
      </div>

      <div className="flex flex-wrap gap-3.5">
        <label className="flex flex-[1_1_200px] flex-col gap-1.5">
          <span className="lbl">Voice</span>
          <select value={s.voice} onChange={(e) => setS({ ...s, voice: e.target.value })} className={fieldClass}>
            <option value="">Default</option>
            {voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          {voiceNote && <span className="text-faint text-xs">{voiceNote}</span>}
        </label>
        <label className="flex flex-[1_1_120px] flex-col gap-1.5">
          <span className="lbl">Language</span>
          <select value={s.language} onChange={(e) => setS({ ...s, language: e.target.value as "en" | "de", voice: "" })} className={fieldClass}>
            <option value="en">English</option>
            <option value="de">Deutsch</option>
          </select>
        </label>
        <label className="flex flex-[1_1_120px] flex-col gap-1.5">
          <span className="lbl">Length</span>
          <select value={s.lengthSec} onChange={(e) => setS({ ...s, lengthSec: Number(e.target.value) as BriefingSettings["lengthSec"] })} className={fieldClass}>
            <option value={30}>about 30 s</option>
            <option value={60}>about 60 s</option>
            <option value={120}>about 2 min</option>
          </select>
        </label>
        <label className="flex flex-[1_1_120px] flex-col gap-1.5">
          <span className="lbl">Speed · {s.speed.toFixed(1)}×</span>
          <input
            type="range"
            min={0.7}
            max={1.5}
            step={0.1}
            value={s.speed}
            onChange={(e) => setS({ ...s, speed: Number(e.target.value) })}
            className="accent-text mt-3"
          />
        </label>
        <label className="flex flex-[1_1_140px] flex-col gap-1.5">
          <span className="lbl">Model</span>
          <select value={s.model} onChange={(e) => setS({ ...s, model: e.target.value as BriefingSettings["model"] })} className={fieldClass}>
            <option value="haiku">Claude Haiku</option>
            <option value="sonnet">Claude Sonnet</option>
          </select>
        </label>
      </div>

      <label className="flex items-center gap-2.5">
        <input type="checkbox" checked={s.caption} onChange={(e) => setS({ ...s, caption: e.target.checked })} className="accent-text h-4 w-4" />
        <span>Show the text as live caption while it speaks</span>
      </label>

      {msg && (
        <span role="alert" className="text-accent text-sm">
          {msg}
        </span>
      )}

      <div className="flex flex-col">
        <span className="lbl pb-2">Recent briefings</span>
        {recent.length === 0 ? (
          <span className="text-muted border-line border-t py-3 text-sm">None yet. Press the microphone or ▶ Preview.</span>
        ) : (
          <ScrollArea maxHeight={240} label="Recent briefings" className="pb-4">
            {recent.map((b) => (
              <details key={b.id} className="border-line group border-t py-2.5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-sm">{b.text}</span>
                  <span className="text-muted shrink-0 font-mono text-[11px]">
                    {new Date(b.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {b.durationSec ?? "?"} s ·{" "}
                    {b.engine === "elevenlabs" ? "ElevenLabs" : "browser"} · ${(b.costUsd ?? 0).toFixed(4)}
                  </span>
                </summary>
                <p className="text-text-soft mt-2 mb-0 text-sm">{b.text}</p>
                <span className="text-faint font-mono text-[11px]">
                  {b.model} · {b.categories.join(", ")}
                </span>
              </details>
            ))}
          </ScrollArea>
        )}
      </div>
    </Card>
  );
}
