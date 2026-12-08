// Owned by milestone "4 · Projects & tasks" (VITA-99). Level 3 project detail.
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";

export default async function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule("projects");
  const { id } = await params;
  return (
    <Shell crumbs={[{ label: "Projects & tasks", href: "/projects" }, { label: `Project ${id}` }]}>
      <Page>
        <Card>
          <EmptyState text="Project detail is being built." />
        </Card>
      </Page>
    </Shell>
  );
}
