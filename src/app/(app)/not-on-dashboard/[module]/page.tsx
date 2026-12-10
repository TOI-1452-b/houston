// Friendly page for a deep link into an inactive module (VITA-132). requireModule() redirects here.
// "Add to dashboard" opens the overview's edit mode with the widget placed (`/?edit=1&add=<id>`),
// the one place widgets are added, so you see where it lands and can move or resize it.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, PillLink } from "@/components/ui/primitives";
import { moduleById } from "@/lib/modules";
import { isModuleActive } from "@/server/dashboard";
import { widgetInfo } from "@/server/dashboard-ops";

export default async function NotOnDashboardPage({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  const m = moduleById(module);
  const info = widgetInfo(module);
  if (!m || !info) notFound();
  if (await isModuleActive(m.id)) redirect(m.href ?? "/");

  return (
    <Shell crumbs={[{ label: m.label }]}>
      <Page>
        <PageTitle title={m.label} />
        <Card className="max-w-[640px] gap-5 px-8 py-8">
          <h2 className="font-display m-0 text-[24px] leading-[1.2] font-light tracking-[-0.02em]">{m.label} is not on your dashboard.</h2>
          <p className="text-text-soft m-0 text-[15px] leading-relaxed">
            A module is only on while its widget is on the dashboard. Adding the {info.title} widget switches on: {info.switchesOn}. Your data and settings are still
            there.
          </p>
          {info.needs && <p className="text-muted m-0 text-sm">Needs {info.needs}.</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <PillLink href={`/?edit=1&add=${m.id}`} variant="primary">
              Add to dashboard
            </PillLink>
            <Link href="/" className="lbl hover:text-text rounded-full px-4 py-2.5 no-underline">
              Back to overview
            </Link>
          </div>
        </Card>
      </Page>
    </Shell>
  );
}
