// Owned by "Connections" (VITA-153). Settings › Connections: Google / Microsoft sign-in, iCloud and
// Proton guided setup, account cards, one-time app registration. Tokens never reach the browser.
import { Card, CardHeader } from "@/components/ui/primitives";
import { ConnectionsPanel } from "@/components/connections/ConnectionsPanel";
import { listConnectionCards, setupStatus } from "@/server/connections";
import { SETUP_SCOPES } from "@/server/connections/providers";
import { getActiveModules } from "@/server/dashboard";

export async function ConnectionsSection() {
  const [cards, setup, active] = await Promise.all([listConnectionCards(), setupStatus(), getActiveModules()]);
  return (
    <Card className="gap-4">
      <CardHeader title="Connections" titleClassName="text-text" className="pb-0" right={<span className="text-muted text-xs">Tokens are stored encrypted</span>} />
      <ConnectionsPanel cards={cards} setup={setup} active={(["calendar", "mail"] as const).filter((m) => active.has(m))} scopes={SETUP_SCOPES} />
    </Card>
  );
}
