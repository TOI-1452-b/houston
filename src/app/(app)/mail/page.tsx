// Owned by milestone "9 · Mail" (VITA-126..131). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function MailPage() {
  await requireModule("mail");
  return (
    <Shell crumbs={[{ label: "Mail" }]}>
      <Page>
        <Card>
          <EmptyState text="Mail is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
