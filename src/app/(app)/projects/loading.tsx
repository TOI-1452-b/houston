// Projects list while it loads: same frame and card sizes as the page, so nothing jumps.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, Skeleton } from "@/components/ui/primitives";

export default function Loading() {
  return (
    <Shell crumbs={[{ label: "Projects & tasks" }]}>
      <Page className="xl:h-full xl:min-h-0 xl:pb-6">
        <PageTitle title="Projects & tasks" summary="Loading…" />
        <div aria-busy className="grid gap-6 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Card aria-label="Projects" className="gap-3 xl:min-h-0">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </Card>
          <Card aria-label="Due" className="gap-3 xl:min-h-0">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </Card>
        </div>
      </Page>
    </Shell>
  );
}
