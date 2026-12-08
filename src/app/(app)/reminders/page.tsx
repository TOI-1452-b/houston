// Owned by milestone "11 · Reminders" (VITA-117, 136, 137, 138). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function RemindersPage() {
  await requireModule("reminders");
  return (
    <Shell crumbs={[{ label: "Reminders" }]}>
      <Page>
        <Card>
          <EmptyState text="Reminders is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
