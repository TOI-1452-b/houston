// Reminders while they load: same frame and card sizes as the page, so nothing jumps.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, Skeleton } from "@/components/ui/primitives";

export default function Loading() {
  return (
    <Shell crumbs={[{ label: "Reminders", href: "/reminders" }]}>
      <Page className="lg:h-full lg:min-h-0 lg:pb-6">
        <PageTitle title="Reminders" summary="Loading…" />
        <div aria-busy className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(320px,5fr)_minmax(0,7fr)]">
          <Card aria-label="Reminders" className="gap-3 px-5 py-5 lg:min-h-0">
            <Skeleton className="h-8 w-56" />
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </Card>
          <Card aria-label="Reminder detail" className="gap-4 lg:min-h-0">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-8 w-48" />
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-8" />
            ))}
          </Card>
        </div>
      </Page>
    </Shell>
  );
}
