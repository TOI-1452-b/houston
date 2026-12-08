// Owned by milestone "10 · Notes" (VITA-133, VITA-135). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function NotesPage() {
  await requireModule("notes");
  return (
    <Shell crumbs={[{ label: "Notes" }]}>
      <Page>
        <Card>
          <EmptyState text="Notes is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
