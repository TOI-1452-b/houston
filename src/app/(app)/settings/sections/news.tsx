// Owned by milestone "3 · News & urgent". Settings › News: rules (boost / mute keywords),
// AI scoring (prompt, threshold, model, budget, notify), a preview, and the RSS sources.
import { NewsRulesForm } from "@/components/news/settings/NewsRulesForm";
import { SourcesCard } from "@/components/news/settings/SourcesCard";
import { getUrgencySettings, listRules, listSources } from "@/server/news/config";
import { scoringStatus } from "@/server/news/scoring";

export async function NewsSection() {
  const [settings, rules, sources, status] = await Promise.all([getUrgencySettings(), listRules(), listSources(), scoringStatus()]);
  return (
    <>
      <NewsRulesForm
        settings={settings}
        rules={rules.map((r) => ({
          id: r.id,
          name: r.name,
          matchTerms: r.matchTerms,
          kind: r.kind,
          weight: r.weight,
          active: r.active,
          scopeCategory: r.scopeCategory,
          scopeSourceId: r.scopeSourceId,
        }))}
        sources={sources.map((s) => ({ id: s.id, name: s.name }))}
        status={status}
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
