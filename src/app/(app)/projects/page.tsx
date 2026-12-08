// Owned by milestone "4 · Projects & tasks" (VITA-97, VITA-98, VITA-99, VITA-110). Design: docs/design/project/.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function ProjectsPage() {
  await requireModule("projects");
  return (
    <Shell crumbs={[{ label: "Projects & tasks" }]}>
      <Page>
        <Card>
          <EmptyState text="Projects & tasks is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
