// Owned by "6 · Assistant & MCP". Settings › Voice briefing (VITA-139).
import { VoiceSettingsForm } from "@/components/assistant/VoiceSettingsForm";
import { hasSetting } from "@/lib/settings";
import { categoryStates, getBriefingSettings, recentBriefings } from "@/server/assistant/briefing";
import { hasElevenLabsKey } from "@/server/assistant/elevenlabs";

export async function VoiceSection() {
  const s = await getBriefingSettings();
  const [categories, elevenKeySet, anthropicKeySet, recent] = await Promise.all([
    categoryStates(s),
    hasElevenLabsKey(),
    hasSetting("anthropic.apiKey"),
    recentBriefings(20),
  ]);
  return (
    <VoiceSettingsForm
      initial={s}
      categories={categories}
      elevenKeySet={elevenKeySet}
      anthropicKeySet={anthropicKeySet}
      recent={recent.map((b) => ({
        id: b.id,
        at: b.createdAt.toISOString(),
        text: b.text,
        model: b.model,
        engine: b.engine,
        durationSec: b.durationSec,
        costUsd: b.costUsd,
        categories: b.categories,
      }))}
    />
  );
}
