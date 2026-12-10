// Owned by milestone "3 · News & urgent" / "6 · Assistant & MCP". Settings › News and urgency:
// urgency threshold, base prompt and rules, and the RSS sources (was the Assistant page, VITA-104).
import { SourcesCard } from "@/components/assistant/SourcesCard";
import { UrgencyCard } from "@/components/assistant/UrgencyCard";
import { listSources } from "@/server/assistant/sources";
import { getUrgencySettings, listRules } from "@/server/assistant/urgency";

export async function NewsSection() {
  const [urgency, rules, sources] = await Promise.all([getUrgencySettings(), listRules(), listSources()]);
  return (
    <>
      <UrgencyCard
        settings={urgency}
        rules={rules.map((r) => ({
          id: r.id,
          name: r.name,
          matchTerms: r.matchTerms,
          weight: r.weight,
          active: r.active,
        }))}
      />
      <SourcesCard
        sources={sources.map((s) => ({
          id: s.id,
          name: s.name,
          url: s.url,
          category: s.category,
          intervalLabel: s.intervalLabel,
          active: s.active,
          lastError: s.lastError,
        }))}
      />
    </>
  );
}
