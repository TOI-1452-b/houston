// 404 inside the app shell (QA SHELL-10): header, ⌘K and a way back stay available
// (VITA-118: header always visible; empty state = one sentence + one action).
import { Shell } from "./Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, PillLink } from "@/components/ui/primitives";

export function NotFoundPage() {
  return (
    <Shell crumbs={[{ label: "Not found" }]}>
      <Page>
        <PageTitle title="Page not found" />
        <Card className="max-w-[640px] gap-5 px-8 py-8">
          <p className="text-text-soft m-0 text-[15px] leading-relaxed">
            There is nothing at this address. It may have moved, or the link is wrong.
          </p>
          <div>
            <PillLink href="/" variant="primary">
              Back to overview
            </PillLink>
          </div>
        </Card>
      </Page>
    </Shell>
  );
}
