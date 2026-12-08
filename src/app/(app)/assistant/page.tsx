// Owned by milestone "6 · Assistant & MCP" (VITA-103, 104, 107, 112, 139). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function AssistantPage() {
  await requireModule("assistant");
  return (
    <Shell crumbs={[{ label: "Assistant" }]}>
      <Page>
        <Card>
          <EmptyState text="Assistant is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
