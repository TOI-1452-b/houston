"use client";
// Voice briefing player (VITA-139): streams the text from /api/voice/briefing, speaks it
// sentence by sentence while Claude is still writing (browser speechSynthesis or OpenAI TTS).
// OpenAI TTS audio streams from GET /api/voice/tts into an <audio> element (playback starts with
// the first bytes), routed through createMediaElementSource → AnalyserNode for the level bars.
import { useCallback, useEffect, useRef, useState } from "react";
import { settingsHref } from "@/lib/settings-sections";

export type PlayerState = "idle" | "thinking" | "speaking" | "error";
type Meta = { engine: "browser" | "openai"; voice: string; language: "en" | "de"; speed: number; caption: boolean };
export type PlayerSnapshot = {
  state: PlayerState;
  sentences: string[];
  current: number;
  elapsed: number;
  total: number;
  error: { message: string; link?: string } | null;
  caption: boolean;
  engine: Meta["engine"];
  levels: number[] | null; // 5 bar levels 0..1 (OpenAI TTS only)
  cached: boolean;
};

const INITIAL: PlayerSnapshot = {
  state: "idle",
  sentences: [],
  current: -1,
  elapsed: 0,
  total: 0,
  error: null,
  caption: true,
  engine: "browser",
  levels: null,
  cached: false,
};

/** Splits off complete sentences (end mark followed by whitespace); returns [sentences, rest]. */
export function takeSentences(buf: string, final = false): [string[], string] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < buf.length; i++) {
    if (!".!?…".includes(buf[i])) continue;
    let end = i + 1;
    while (end < buf.length && `.!?…"')]`.includes(buf[end])) end++;
    if (end >= buf.length || !/\s/.test(buf[end])) {
      i = end - 1;
      continue; // "3.5" or the stream may still continue
    }
    const sentence = buf.slice(from, end).trim();
    if (sentence) out.push(sentence);
    from = end;
    i = end - 1;
  }
  let rest = buf.slice(from);
  if (final && rest.trim()) {
    out.push(rest.trim());
    rest = "";
  }
  return [out, rest];
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

export function useBriefingPlayer() {
  const [snap, setSnap] = useState<PlayerSnapshot>(INITIAL);
  const run = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const audio = useRef<{ ctx: AudioContext; el?: HTMLAudioElement; next?: HTMLAudioElement; raf?: number } | null>(null);
  const timer = useRef<number | null>(null);

  const patch = useCallback((p: Partial<PlayerSnapshot> | ((s: PlayerSnapshot) => Partial<PlayerSnapshot>)) => {
    setSnap((s) => ({ ...s, ...(typeof p === "function" ? p(s) : p) }));
  }, []);

  const cleanup = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    if (audio.current) {
      for (const el of [audio.current.el, audio.current.next]) {
        if (!el) continue;
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
      if (audio.current.raf) cancelAnimationFrame(audio.current.raf);
      void audio.current.ctx.close().catch(() => {});
      audio.current = null;
    }
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
  }, []);

  const stop = useCallback(() => {
    run.current++;
    cleanup();
    setSnap(INITIAL);
  }, [cleanup]);

  useEffect(() => () => cleanup(), [cleanup]);

  const start = useCallback(
    async (opts: { preview?: boolean; settings?: unknown } = {}) => {
      cleanup();
      const id = ++run.current;
      const alive = () => run.current === id;
      setSnap({ ...INITIAL, state: "thinking" });

      const fail = (message: string, link?: string) => {
        if (!alive()) return;
        cleanup();
        patch({ state: "error", error: { message, link }, levels: null });
      };

      // ---- speaking queue ----
      let meta: Meta = { engine: "browser", voice: "", language: "en", speed: 1, caption: true };
      const queue: { text: string; index: number; el?: HTMLAudioElement }[] = [];
      let speaking = false;
      let streamDone = false;
      let allWords = 0;
      const allSentences: string[] = [];
      let startedAt = 0;

      const startClock = () => {
        if (startedAt) return;
        startedAt = Date.now();
        timer.current = window.setInterval(() => {
          if (alive()) patch({ elapsed: Math.round((Date.now() - startedAt) / 1000) });
        }, 250);
      };
      const finishIfDone = () => {
        if (!alive() || speaking || queue.length || !streamDone) return;
        cleanup();
        setSnap(INITIAL);
      };

      const browserVoice = () => {
        const voices = window.speechSynthesis.getVoices();
        const lang = meta.language === "de" ? "de" : "en";
        return (
          voices.find((v) => v.name === meta.voice) ??
          voices.find((v) => v.lang.toLowerCase().startsWith(lang) && v.localService) ??
          voices.find((v) => v.lang.toLowerCase().startsWith(lang)) ??
          null
        );
      };

      const speakNextBrowser = () => {
        const item = queue.shift();
        if (!item) return finishIfDone();
        speaking = true;
        const u = new SpeechSynthesisUtterance(item.text);
        const v = browserVoice();
        if (v) u.voice = v;
        u.lang = v?.lang ?? (meta.language === "de" ? "de-DE" : "en-GB");
        u.rate = meta.speed;
        u.onstart = () => {
          if (!alive()) return;
          startClock();
          patch({ state: "speaking", current: item.index });
        };
        u.onend = () => {
          if (!alive()) return;
          speaking = false;
          speakNextBrowser();
        };
        u.onerror = (e) => {
          if (!alive() || e.error === "interrupted" || e.error === "canceled") return;
          fail("The browser voice failed. Pick another voice in Settings.", settingsHref("voice"));
        };
        window.speechSynthesis.speak(u);
      };

      const ttsUrl = (text: string) =>
        `/api/voice/tts?${new URLSearchParams({ text, voice: meta.voice, speed: String(meta.speed), language: meta.language })}`;
      const audioFor = (text: string) => {
        const el = new Audio();
        el.preload = "auto";
        el.src = ttsUrl(text);
        return el;
      };
      // The <audio> element hides the server's error text; ask again by POST to show it.
      const ttsError = async (text: string) => {
        try {
          const r = await fetch("/api/voice/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: text.slice(0, 40), voice: meta.voice, speed: meta.speed, language: meta.language }),
            signal: abort.current?.signal,
          });
          if (r.ok) return "OpenAI TTS audio couldn't be played in this browser.";
          return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "OpenAI TTS failed.";
        } catch {
          return "OpenAI TTS failed.";
        }
      };

      const speakNextOpenAI = async () => {
        const item = queue.shift();
        if (!item) return finishIfDone();
        speaking = true;
        try {
          if (!audio.current) audio.current = { ctx: new AudioContext() };
          const a = audio.current;
          const el = item.el ?? audioFor(item.text);
          if (a.next === el) a.next = undefined;
          a.el = el;
          const an = a.ctx.createAnalyser();
          an.fftSize = 64;
          a.ctx.createMediaElementSource(el).connect(an).connect(a.ctx.destination);
          const data = new Uint8Array(an.frequencyBinCount);
          const tick = () => {
            if (!alive() || !audio.current) return;
            an.getByteFrequencyData(data);
            const step = Math.floor(data.length / 5);
            patch({ levels: [0, 1, 2, 3, 4].map((i) => Math.min(1, data[i * step + 1] / 200)) });
            audio.current.raf = requestAnimationFrame(tick);
          };
          el.onended = () => {
            if (!alive()) return;
            if (audio.current?.raf) cancelAnimationFrame(audio.current.raf);
            speaking = false;
            void speakNextOpenAI();
          };
          el.onerror = async () => {
            if (!alive()) return;
            fail(await ttsError(item.text), settingsHref("voice"));
          };
          el.onplaying = () => {
            if (!alive()) return;
            startClock();
            patch({ state: "speaking", current: item.index });
            // Start buffering the next sentence while this one plays.
            if (queue[0] && !queue[0].el && audio.current) queue[0].el = audio.current.next = audioFor(queue[0].text);
          };
          if (a.ctx.state === "suspended") await a.ctx.resume().catch(() => {});
          if (!alive()) return;
          await el.play();
          tick();
        } catch (e) {
          // A source that fails to load (e.g. the server answered 502) rejects play() with
          // NotSupportedError; el.onerror then shows the server's message, so don't race it.
          const name = (e as Error).name;
          if (alive() && name !== "AbortError" && name !== "NotSupportedError")
            fail((e as Error).message, settingsHref("voice"));
        }
      };

      const enqueue = (sentences: string[]) => {
        if (!sentences.length) return;
        for (const t of sentences) {
          queue.push({ text: t, index: allSentences.length });
          allSentences.push(t);
        }
        allWords += sentences.reduce((a, t) => a + words(t), 0);
        const list = [...allSentences];
        patch({ sentences: list, total: Math.max(1, Math.round(allWords / 2.5 / meta.speed)) });
        queueMicrotask(() => {
          if (!alive() || speaking) return;
          if (meta.engine === "openai") void speakNextOpenAI();
          else speakNextBrowser();
        });
      };

      // ---- stream ----
      abort.current = new AbortController();
      let res: Response;
      try {
        res = await fetch("/api/voice/briefing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ preview: !!opts.preview, settings: opts.settings }),
          signal: abort.current.signal,
        });
      } catch (e) {
        if ((e as Error).name !== "AbortError") fail("Couldn't reach the server.");
        return;
      }
      if (!res.ok || !res.body) return fail(`Briefing failed (${res.status}).`);

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let lineBuf = "";
      let textBuf = "";
      try {
        while (alive()) {
          const { value, done } = await reader.read();
          if (done) break;
          lineBuf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = lineBuf.indexOf("\n")) >= 0) {
            const line = lineBuf.slice(0, nl).trim();
            lineBuf = lineBuf.slice(nl + 1);
            if (!line) continue;
            const ev = JSON.parse(line);
            if (ev.t === "meta") {
              meta = ev.settings;
              if (meta.engine === "browser" && !("speechSynthesis" in window))
                return fail(
                  "This browser has no speech voice. Use OpenAI TTS or another browser.",
                  settingsHref("voice"),
                );
              patch({ caption: meta.caption, engine: meta.engine, cached: ev.cached });
            } else if (ev.t === "text") {
              textBuf += ev.v;
              const [s, rest] = takeSentences(textBuf);
              textBuf = rest;
              enqueue(s);
            } else if (ev.t === "done") {
              const [s] = takeSentences(textBuf, true);
              textBuf = "";
              enqueue(s);
              patch({ total: Math.round(ev.durationSec) });
            } else if (ev.t === "error") {
              return fail(ev.message, ev.link);
            }
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") fail("The briefing stream broke off.");
        return;
      }
      streamDone = true;
      queueMicrotask(finishIfDone);
    },
    [cleanup, patch],
  );

  return { snap, start, stop };
}
