// Owned by milestone "3 · News & urgent" (VITA-94, VITA-95, VITA-96, VITA-108, VITA-109). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function NewsPage() {
  await requireModule("news");
  return (
    <Shell crumbs={[{ label: "News & urgent" }]}>
      <Page>
        <Card>
          <EmptyState text="News & urgent is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
