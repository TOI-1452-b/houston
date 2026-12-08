// Owned by "6 · Assistant & MCP". Settings › Voice briefing (VITA-139).
import { VoiceSettingsForm } from "@/components/assistant/VoiceSettingsForm";
import { hasSetting } from "@/lib/settings";
import { categoryStates, getBriefingSettings, recentBriefings } from "@/server/assistant/briefing";
import { hasOpenAIKey } from "@/server/assistant/openai-tts";

export async function VoiceSection() {
  const s = await getBriefingSettings();
  const [categories, openaiKeySet, anthropicKeySet, recent] = await Promise.all([
    categoryStates(s),
    hasOpenAIKey(),
    hasSetting("anthropic.apiKey"),
    recentBriefings(20),
  ]);
  return (
    <VoiceSettingsForm
      initial={s}
      categories={categories}
      openaiKeySet={openaiKeySet}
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
