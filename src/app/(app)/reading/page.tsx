// Owned by milestone "5 · Reading" (VITA-100, 101, 102, 111, 115, 116). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function ReadingPage() {
  await requireModule("reading");
  return (
    <Shell crumbs={[{ label: "Reading" }]}>
      <Page>
        <Card>
          <EmptyState text="Reading is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
