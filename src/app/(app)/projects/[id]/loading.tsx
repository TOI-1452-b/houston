// Project board while it loads: title, milestone strip and four columns in their final places.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Skeleton } from "@/components/ui/primitives";

export default function Loading() {
  return (
    <Shell crumbs={[{ label: "Projects", href: "/projects" }, { label: "Loading…" }]}>
      <Page full>
        <div aria-busy className="flex h-full min-h-0 flex-col gap-6">
          <PageTitle title={<Skeleton className="h-9 w-64" />} summary="Loading…" />
          <section aria-label="Milestones" data-glass className="bg-card border-border flex h-[104px] shrink-0 gap-2 rounded-card border px-5 py-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-full w-[188px]" />
            ))}
          </section>
          <section aria-label="Board" data-glass className="bg-card border-border grid min-h-[320px] flex-1 grid-cols-[repeat(4,minmax(200px,1fr))] gap-2.5 overflow-hidden rounded-card border p-4 sm:px-5">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-full" />
            ))}
          </section>
        </div>
      </Page>
    </Shell>
  );
}
