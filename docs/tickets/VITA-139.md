# VITA-139 · Voice briefing: microphone next to the search bar – Claude summarizes what matters and reads it aloud

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** overview header (microphone right of the search field; switch the board state "voice" to thinking / speaking) and Settings › Voice briefing.

## Goal

One click on the microphone and Claude tells me what matters right now: what's overdue, what's next, what's urgent. Hands-free, about a minute.

## How it works

1. Click the microphone (or shortcut `V` on the overview)
2. The server collects a compact snapshot of the **enabled categories** (only modules whose widget is on the dashboard, VITA-132): e.g. overdue and due-today tasks, next 3 events and free time, mail waiting on me, urgent news (score ≥ threshold), overdue reminders, reading progress vs. goal
3. Snapshot + **summary prompt** from Settings go to the Anthropic API (default model Claude Haiku, selectable). Output is plain spoken text, no markdown, target length from Settings
4. The text is read aloud by the selected **voice engine** while a live caption shows below the header

**Important:** Anthropic has no text-to-speech API. Claude writes the briefing; a separate engine speaks it:

| Engine | Cost | Notes |
| -- | -- | -- |
| **Browser voice** (default) | Free | Web Speech API `speechSynthesis`, voices from the OS/browser; quality depends on the device |
| **OpenAI TTS** (optional) | Paid by OpenAI, about $0.015 per minute of speech | Model `gpt-4o-mini-tts`, natural voices (alloy, ash, coral, nova, sage, …), English and German; key in Settings, stored encrypted, in the secrets denylist (VITA-107). Streaming playback so speech starts while Claude is still writing |

> [!NOTE]
> Changed 2026-12-09: OpenAI TTS replaces ElevenLabs as the optional natural-voice engine (owner decision). The Claude API has no text-to-speech.

## Microphone states and animation

- [ ] **Idle:** round 40 px button, mic icon, same style as the gear
- [ ] **Thinking** (collecting + Claude writing): a thin rotating gradient ring around the button (violet → blue → green) and three softly bouncing dots instead of the icon
- [ ] **Speaking:** green border, 5 moving bars (equalizer) and a soft pulse ring; with OpenAI TTS the bars follow the real audio level (Web Audio `AnalyserNode`), with the browser voice they animate on a loop
- [ ] Caption card under the header: state label, live text (current sentence highlighted), elapsed / total time, **Stop**
- [ ] Click again or Esc stops at once; errors (no key, no voice available) show in the caption with a link to Settings
- [ ] `prefers-reduced-motion`: no spinning or bouncing, only a color change

## Settings › Voice briefing (new section in VITA-113)

- [ ] **Summary prompt:** multi-line editable text with a sensible default, variables `{today}`, `{time}`, `{name}`, `{categories}`, **Reset to default**
- [ ] **Categories:** one switch per module (News, Projects, Calendar, Mail, Reminders, Reading, Notes, Assistant). A category whose widget is **not on the dashboard** is shown **greyed out and disabled** ("Not on dashboard", tooltip: add the widget to use it); its old on/off choice is kept and comes back when the widget is added
- [ ] **Voice engine:** Browser voice (free) / OpenAI TTS (+ API key field); **Voice** picker filled from the engine; **Language** (English / Deutsch); **Length** (30 s / 60 s / 2 min); **Speed**; **Model**
- [ ] Switch "Show the text as live caption"
- [ ] **▶ Preview** plays a briefing with the current settings

## Data and privacy

- [ ] Only the snapshot is sent to Claude (titles, times, names), never mail bodies or full notes; the snapshot builder is unit-tested per category
- [ ] Each run is stored in `briefings` (time, categories, prompt version, text, model, engine, duration, cost estimate); last 20 visible as "Recent briefings" under the Settings section
- [ ] Short cache: a second click within 2 minutes replays the last briefing instead of calling Claude again

## MCP

- [ ] `get_voice_briefing_settings` / `update_voice_briefing_settings` (prompt, categories, engine, voice, language, length; no keys)
- [ ] `get_briefing_text` returns the same summary as text, so Claude Desktop can ask "What would my briefing say right now?"

## Acceptance criteria

- [ ] With only the Anthropic key set, the briefing plays with the browser voice at no extra cost
- [ ] Removing a widget greys out its category in Settings and removes it from the next briefing
- [ ] Speech starts within 3 s with OpenAI TTS streaming, within 5 s with the browser voice
- [ ] The animation matches the design: rotating ring while thinking, moving bars while speaking
