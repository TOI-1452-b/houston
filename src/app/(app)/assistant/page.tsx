// Owned by milestone "6 · Assistant & MCP" (VITA-104). Design: docs/design/project/Settings.dc.html.
import { Shell } from "@/components/shell/Shell";
import { CardRow, Page, PageTitle } from "@/components/ui/layout";
import { Chip, KpiCard, KpiRow } from "@/components/ui/primitives";
import { McpCard } from "@/components/assistant/McpCard";
import { SourcesCard } from "@/components/assistant/SourcesCard";
import { UrgencyCard } from "@/components/assistant/UrgencyCard";
import { requireModule } from "@/server/guards";
import { mcpCardProps } from "@/server/assistant/mcp-card";
import { listSources } from "@/server/assistant/sources";
import { getAssistantStats } from "@/server/assistant/stats";
import { getUrgencySettings, listRules } from "@/server/assistant/urgency";

export default async function AssistantPage() {
  await requireModule("assistant");
  const [stats, urgency, rules, sources, mcp] = await Promise.all([
    getAssistantStats(),
    getUrgencySettings(),
    listRules(),
    listSources(),
    mcpCardProps(),
  ]);
  return (
    <Shell crumbs={[{ label: "Assistant" }]}>
      <Page>
        <PageTitle
          title="Assistant"
          actions={
        mcp.connected ? (
          <Chip tone="ok" dot>
            Connected · {mcp.clientLabel ?? "Claude"}
          </Chip>
        ) : (
          <Chip tone="muted" dot>
            Claude not connected
          </Chip>
        )
          }
        />
        <KpiRow>
          <KpiCard label="MCP calls today" value={stats.mcpCallsToday} />
          <KpiCard label="Urgency threshold" value={stats.urgencyThreshold} />
          <KpiCard label="Active rules" value={stats.activeRules} />
          <KpiCard label="Items scored today" value={stats.itemsScoredToday} />
        </KpiRow>
        <CardRow>
          <UrgencyCard
            settings={urgency}
            rules={rules.map((r) => ({ id: r.id, name: r.name, matchTerms: r.matchTerms, weight: r.weight, active: r.active }))}
          />
          <div className="flex min-w-0 flex-[2_1_360px] flex-col gap-4">
            <McpCard {...mcp} id="mcp" />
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
          </div>
        </CardRow>
      </Page>
    </Shell>
  );
}
