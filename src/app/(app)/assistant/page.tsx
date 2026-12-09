// Owned by milestone "6 · Assistant & MCP" (VITA-104). Design: docs/design/project/Settings.dc.html.
// VITA-150: no stat-card row (the cards below show threshold and rules); one summary line that
// explains its zeros. The connection status lives once, in the MCP card.
import Link from "next/link";
import { Shell } from "@/components/shell/Shell";
import { CardRow, Page, PageTitle } from "@/components/ui/layout";
import { McpCard } from "@/components/assistant/McpCard";
import { SourcesCard } from "@/components/assistant/SourcesCard";
import { UrgencyCard } from "@/components/assistant/UrgencyCard";
import { hasSetting } from "@/lib/settings";
import { requireModule } from "@/server/guards";
import { mcpCardProps } from "@/server/assistant/mcp-card";
import { listSources } from "@/server/assistant/sources";
import { getAssistantStats } from "@/server/assistant/stats";
import { getUrgencySettings, listRules } from "@/server/assistant/urgency";

const fixLink = "text-text underline decoration-border-strong underline-offset-2 hover:decoration-text";

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export default async function AssistantPage() {
  await requireModule("assistant");
  const [stats, urgency, rules, sources, mcp, anthropicKey] = await Promise.all([
    getAssistantStats(),
    getUrgencySettings(),
    listRules(),
    listSources(),
    mcpCardProps(),
    hasSetting("anthropic.apiKey"),
  ]);

  const calls =
    stats.mcpCallsToday > 0 ? (
      <>{plural(stats.mcpCallsToday, "MCP call", "MCP calls")} today</>
    ) : mcp.connected ? (
      <>No MCP calls today</>
    ) : (
      <>
        No MCP calls today:{" "}
        <a href="#mcp" className={fixLink}>
          {mcp.tokenSet ? "connect Claude" : "create a token"}
        </a>
      </>
    );
  const scored = !anthropicKey ? (
    <>
      Scoring is off without an Anthropic API key:{" "}
      <Link href="/settings#email" className={fixLink}>
        add it in Settings
      </Link>
    </>
  ) : stats.itemsScoredToday > 0 ? (
    <>{plural(stats.itemsScoredToday, "item", "items")} scored today</>
  ) : (
    <>No new items scored today</>
  );

  return (
    <Shell crumbs={[{ label: "Assistant" }]}>
      <Page>
        <PageTitle
          title="Assistant"
          summary={
            <>
              {calls} · {scored}
            </>
          }
        />
        <CardRow>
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
