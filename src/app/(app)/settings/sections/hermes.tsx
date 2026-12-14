// Owned by "Agents" (VITA-154). Settings › Hermes agents: address and API_SERVER_KEY of the Hermes
// gateway, a connection test, per-profile keys and the config that registers Houston in Hermes.
// Keys are stored encrypted and never reach the browser (masks only).
import { HermesSettings } from "@/components/agents/HermesSettings";
import { SettingsNote } from "@/components/settings/rows";
import { mcpEndpoint } from "@/server/assistant/mcp";
import { getHermesPublic } from "@/server/agents/config";

export async function HermesSection() {
  const cfg = await getHermesPublic();
  return (
    <>
      <SettingsNote>
        Hermes runs long agent work (research, sourcing, triage). Houston dispatches runs to it and keeps the results on
        your projects. Keys are stored encrypted and never shown again.
      </SettingsNote>
      <HermesSettings initial={cfg} mcpUrl={mcpEndpoint()} />
    </>
  );
}
