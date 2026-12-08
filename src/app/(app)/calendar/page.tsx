// Owned by milestone "8 · Calendar" (VITA-119..125). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function CalendarPage() {
  await requireModule("calendar");
  return (
    <Shell crumbs={[{ label: "Calendar" }]}>
      <Page>
        <Card>
          <EmptyState text="Calendar is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
