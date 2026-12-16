"use client";
// Settings › Voice briefing (VITA-139).
import { useEffect, useMemo, useState } from "react";
import { Play } from "lucide-react";
import { Card, Chip, PillButton, PillLink, Segmented, fieldClass } from "@/components/ui/primitives";
import { ScrollArea } from "@/components/ui/layout";
import { cn } from "@/lib/cn";
import { saveBriefingSettingsAction, saveOpenAIKeyAction } from "@/server/assistant/actions";
import { DEFAULT_OPENAI_VOICE, DEFAULT_PROMPT, OPENAI_VOICES, PROMPT_VARIABLES, type BriefingSettings } from "@/server/assistant/briefing/settings-core";
import { useSectionSave } from "@/components/settings/save-context";
import { BriefingCaption } from "./BriefingCaption";
import { useBriefingPlayer } from "./useBriefingPlayer";

type Cat = { id: keyof BriefingSettings["categories"]; label: string; desc: string; on: boolean; available: boolean };
type Recent = { id: number; at: string; text: string; model: string; engine: string; durationSec: number | null; costUsd: number | null; categories: string[] };

export function VoiceSettingsForm({
  initial,
  categories,
  openaiKeySet,
  anthropicKeySet,
  recent,
}: {
  initial: BriefingSettings;
  categories: Cat[];
  openaiKeySet: boolean;
  anthropicKeySet: boolean;
  recent: Recent[];
}) {
  const [saved, setSaved] = useState(initial);
  const [s, setS] = useState(initial);
  const [key, setKey] = useState("");
  const [keySet, setKeySet] = useState(openaiKeySet);
  const [msg, setMsg] = useState<string | null>(null);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[] | null>(null);
  const { snap, start: play, stop } = useBriefingPlayer();
  // After an error the caption shows the message; the button goes back to Preview so it can be retried.
  const busy = snap.state === "thinking" || snap.state === "speaking";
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

  let voices: { id: string; name: string }[] = [];
  let voiceNote: string | null = null;
  if (s.engine === "browser") {
    if (browserVoices === null) voiceNote = typeof window !== "undefined" && !("speechSynthesis" in window) ? "This browser has no speech voices." : null;
    else {
      voices = browserVoices.filter((v) => v.lang.toLowerCase().startsWith(s.language)).map((v) => ({ id: v.name, name: `${v.name} (${v.lang})` }));
      if (!voices.length) voiceNote = `No ${s.language === "de" ? "German" : "English"} voice found in this browser.`;
    }
  } else {
    voices = OPENAI_VOICES.map((v) => ({ id: v, name: v[0].toUpperCase() + v.slice(1) }));
    voiceNote = keySet ? "OpenAI voices speak English and German; marin and cedar sound best." : "Add an OpenAI key and save to hear these voices.";
  }

  // Saved by the page-level "Save changes" pill (VITA-113).
  useSectionSave("voice", dirty, async () => {
    if (key !== "") {
      const r = await saveOpenAIKeyAction(key);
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
        <span className="text-muted text-[13px]">Plays from the microphone next to the search bar, or press V.</span>
        <span className="flex items-center gap-2">
          <PillButton
            size="sm"
            variant="soft"
            type="button"
            onClick={() => (busy ? stop() : void play({ preview: true, settings: s }))}
          >
            {busy ? (
              "Stop"
            ) : (
              <>
                <Play size={13} aria-hidden /> Preview
              </>
            )}
          </PillButton>
        </span>
      </div>
      {!anthropicKeySet && (
        <span className="text-accent-text text-xs">
          Needs the Anthropic API key (Settings › Email and API keys). Claude writes the briefing; your browser or
          OpenAI TTS reads it.
        </span>
      )}
      <BriefingCaption snap={snap} onStop={stop} inline />

      <div id="voice-prompt" className="flex flex-col gap-1.5">
        <span className="lbl flex flex-wrap justify-between gap-x-3">
          Summary prompt <span>Sent to Claude with the data of the categories below</span>
        </span>
        <textarea
          rows={6}
          value={s.prompt}
          onChange={(e) => setS({ ...s, prompt: e.target.value })}
          className={cn(fieldClass, "h-auto resize-y py-3 leading-[1.55]")}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted py-1 text-[12px]">Insert:</span>
          {PROMPT_VARIABLES.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setS({ ...s, prompt: `${s.prompt.trimEnd()} ${v}` })}
              className="bg-chip border-border text-text-soft hover:bg-chip-hover hover:text-text rounded-chip cursor-pointer border px-2 py-0.5 font-mono text-[11px] transition-colors duration-150"
            >
              {v}
            </button>
          ))}
          <PillButton size="sm" variant="ghost" type="button" className="ml-auto" onClick={() => setS({ ...s, prompt: DEFAULT_PROMPT })}>
            Reset to default
          </PillButton>
        </div>
      </div>

      <div id="voice-categories" className="flex flex-col gap-2">
        <span className="lbl flex flex-wrap justify-between gap-x-3">
          Categories <span>Only widgets on your dashboard can be used</span>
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
                  "rounded-inner flex items-center gap-3 border px-3.5 py-3 text-left transition-[background-color,border-color] duration-150 ease-out",
                  c.available ? "bg-inner border-line hover:border-border-strong cursor-pointer" : "border-border cursor-not-allowed border-dashed",
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("text-sm", c.available ? "text-text" : "text-faint")}>{c.label}</span>
                  <span className={cn("text-xs", c.available ? "text-muted" : "text-faint")}>{c.available ? c.desc : "Not on dashboard"}</span>
                </span>
                <span className={cn("relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors duration-150", c.available && on ? "bg-accent border-accent" : "bg-inner border-border-strong")}>
                  <span
                    className={cn(
                      "inline-block h-[18px] w-[18px] rounded-full transition-transform duration-150",
                      c.available && on ? "bg-accent-ink translate-x-[18px]" : "bg-muted translate-x-[2px]",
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

      <div id="voice-engine" className="flex flex-wrap gap-3.5">
        <div className="flex flex-[2_1_300px] flex-col gap-1.5">
          <span className="lbl">Voice engine</span>
          <Segmented
            value={s.engine}
            onChange={(engine) => setS({ ...s, engine, voice: "" })}
            options={[
              { value: "browser", label: "Browser voice (free)" },
              { value: "openai", label: "OpenAI TTS" },
            ]}
          />
          <span className="text-muted text-xs">
            {s.engine === "openai"
              ? "Natural voices (gpt-4o-mini-tts), needs an OpenAI key; billed by OpenAI, about $0.015 per minute of speech."
              : "Uses the voices built into your browser and OS. No key, no cost."}
          </span>
        </div>
        {s.engine === "openai" && (
          <label className="flex flex-[1_1_240px] flex-col gap-1.5">
            <span className="lbl flex items-center gap-2">
              OpenAI API key <Chip tone={keySet ? "ok" : "muted"}>{keySet ? "set" : "not set"}</Chip>
            </span>
            <input
              type="password"
              autoComplete="off"
              placeholder={keySet ? "•••••••••••• (type to replace)" : "sk-…"}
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
            <option value="">{s.engine === "openai" ? `Default (${DEFAULT_OPENAI_VOICE})` : "Default"}</option>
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
          <span className="lbl">
            Speed, <span className="num font-mono">{s.speed.toFixed(1)}×</span>
          </span>
          <input
            type="range"
            min={0.7}
            max={1.5}
            step={0.1}
            value={s.speed}
            onChange={(e) => setS({ ...s, speed: Number(e.target.value) })}
            className="accent-accent mt-3"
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
        <input type="checkbox" checked={s.caption} onChange={(e) => setS({ ...s, caption: e.target.checked })} className="accent-blue h-4 w-4" />
        <span>Show the text as live caption while it speaks</span>
      </label>

      {msg && (
        <span role="alert" className="text-bad text-[13px]">
          {msg}
        </span>
      )}

      <div id="voice-recent" className="flex flex-col">
        <span className="lbl pb-2">Recent briefings</span>
        {recent.length === 0 ? (
          <span className="text-muted border-line border-t py-3 text-sm">None yet. Press the microphone or Preview.</span>
        ) : (
          <ScrollArea maxHeight={240} label="Recent briefings" className="pb-4">
            {recent.map((b) => (
              <details key={b.id} className="border-line group border-t py-2.5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-sm">{b.text}</span>
                  <span className="text-muted shrink-0 font-mono text-[11px]">
                    {new Date(b.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}, {b.durationSec ?? "?"} s,{" "}
                    {b.engine === "openai" ? "OpenAI TTS" : "browser"}, ${(b.costUsd ?? 0).toFixed(4)}
                  </span>
                </summary>
                <p className="text-text-soft mt-2 mb-0 text-sm">{b.text}</p>
                <span className="text-faint font-mono text-[11px]">
                  {b.model}, {b.categories.join(", ")}
                </span>
              </details>
            ))}
          </ScrollArea>
        )}
      </div>
    </Card>
  );
}
