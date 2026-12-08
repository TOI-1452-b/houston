// Component gallery (VITA-91). Every base component in its states.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle, CardRow, ScrollArea, SideNav } from "@/components/ui/layout";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Settings, Mic } from "lucide-react";
import { Card, CardHeader, Chip, KpiCard, KpiRow, PillButton, ProgressBar, ScoreBadge, Tile, EmptyState, Skeleton, Field, fieldClass, IconButton } from "@/components/ui/primitives";
import { ProgressRing, SmoothLineChart, MiniBars, Heatmap } from "@/components/ui/charts";
import { SegmentedDemo } from "./SegmentedDemo";

export default function ComponentsPage() {
  return (
    <Shell crumbs={[{ label: "Components" }]}>
      <Page>
        <PageTitle title="Components" summary="Shared UI building blocks (dev only)." />
        <KpiRow>
          <KpiCard label="Urgent" value={3} accent />
          <KpiCard label="Important" value={17} />
          <KpiCard label="Needed per day" value="10.4" unit="pages" />
          <KpiCard label="Loading" value={<Skeleton className="h-11 w-20" />} />
        </KpiRow>
        <CardRow>
          <Tile href="/dev/components" className="flex-[2_1_400px]">
            <div className="flex items-center justify-between">
              <span className="lbl">Tile</span>
              <Chip tone="accent">1 at risk</Chip>
            </div>
            <div className="flex items-center justify-between gap-6">
              <span className="big text-[80px]">4</span>
              <ProgressRing value={62} sublabel="THIS WEEK" />
            </div>
          </Tile>
          <Card className="flex-[1_1_260px] gap-4">
            <CardHeader title="Chips & buttons" />
            <div className="flex flex-wrap gap-2">
              <Chip>neutral</Chip>
              <Chip tone="accent">accent</Chip>
              <Chip tone="ok" dot>
                ok
              </Chip>
              <Chip tone="muted">muted</Chip>
            </div>
            <div className="flex flex-wrap gap-2">
              <PillButton variant="primary">+ New task</PillButton>
              <PillButton>Outline</PillButton>
              <PillButton variant="soft" size="sm">
                Soft
              </PillButton>
              <PillButton variant="danger" size="sm">
                Delete
              </PillButton>
              <PillButton disabled size="sm">
                Disabled
              </PillButton>
            </div>
            <div className="flex items-center gap-3">
              <ScoreBadge score={96} />
              <ScoreBadge score={54} />
              <ProgressBar value={55} />
              <ProgressBar value={30} color="#F08A6E" />
            </div>
          </Card>
        </CardRow>
        <CardRow>
          <Card className="flex-[1_1_300px]">
            <CardHeader title="Segmented" />
            <SegmentedDemo />
            <CardHeader title="Fields" className="pt-6" />
            <div className="flex flex-col gap-3">
              <Field label="Finish by">
                <input className={fieldClass} defaultValue="2026-12-31" />
              </Field>
              <Field label="Period">
                <select className={fieldClass}>
                  <option>Until date</option>
                  <option>Pages per week</option>
                </select>
              </Field>
            </div>
          </Card>
          <Card className="flex-[1_1_300px]">
            <CardHeader title="ScrollArea (max 200px)" />
            <ScrollArea maxHeight={200} label="Demo list">
              {Array.from({ length: 14 }, (_, i) => (
                <div key={i} className="border-line border-t py-3">
                  Row {i + 1}
                </div>
              ))}
            </ScrollArea>
          </Card>
          <Card className="flex-[1_1_300px]">
            <CardHeader title="Empty state" />
            <EmptyState text="No mailbox connected yet." action={<PillButton size="sm">Connect mailbox</PillButton>} />
          </Card>
        </CardRow>
        <CardRow>
          <Card className="flex-[2_1_400px]">
            <CardHeader title="SmoothLineChart" />
            <SmoothLineChart
              label="Demo"
              series={[
                { values: [3, 5, 4, 8, 6, 9, 7], color: "#8DB8A9", fill: "rgba(141,184,169,.12)" },
                { values: [2, 3, 6, 4, 5, 4, 6], color: "#EDEBE6", fill: "rgba(237,235,230,.08)" },
              ]}
            />
          </Card>
          <Card className="flex-[1_1_240px] gap-4">
            <CardHeader title="MiniBars & Heatmap" />
            <MiniBars
              bars={[
                { label: "Tech", value: 92, color: "#EDEBE6" },
                { label: "YC", value: 18 },
                { label: "World", value: 61 },
                { label: "Res", value: 43 },
              ]}
            />
            <Heatmap values={Array.from({ length: 28 }, (_, i) => (i * 7) % 13)} />
          </Card>
        </CardRow>
        <CardRow>
          <Card className="flex-[1_1_300px] gap-4">
            <CardHeader title="Breadcrumb" />
            <Breadcrumb crumbs={[{ label: "Projects", href: "/projects" }, { label: "Request Tracker" }]} />
            <CardHeader title="IconButton" className="pt-4" />
            <div className="flex gap-2">
              <IconButton aria-label="Voice briefing">
                <Mic size={16} aria-hidden />
              </IconButton>
              <IconButton aria-label="Settings">
                <Settings size={16} aria-hidden />
              </IconButton>
              <IconButton aria-label="Disabled" disabled className="opacity-40">
                <Settings size={16} aria-hidden />
              </IconButton>
            </div>
          </Card>
          <Card className="flex-[1_1_300px] gap-4">
            <CardHeader title="ProgressRing" />
            <div className="flex flex-wrap items-center gap-4">
              <ProgressRing value={0} size={84} stroke={8} sublabel="EMPTY" />
              <ProgressRing value={62} size={84} stroke={8} sublabel="ON TRACK" color="#8DB8A9" />
              <ProgressRing value={18} size={84} stroke={8} sublabel="AT RISK" color="#F08A6E" />
              <ProgressRing value={100} size={84} stroke={8} sublabel="DONE" />
            </div>
          </Card>
          <Card className="flex-[1_1_300px] gap-3">
            <CardHeader title="Tile states" />
            <p className="text-muted m-0 text-[13px]">
              Hover lifts 2 px and lightens; keyboard focus shows the ring. Tab to the tile above to see focus.
            </p>
            <Tile href="/dev/components" className="min-h-0 p-5">
              <span className="lbl">Small tile</span>
              <span className="big text-[40px]">12</span>
            </Tile>
          </Card>
        </CardRow>
        <CardRow>
          <Card className="flex-[1_1_100%] gap-4">
            <CardHeader title="SideNav (sticky, follows the section in view; pill row on phone width)" />
            <div className="flex flex-col gap-4 md:flex-row">
              <SideNav
                items={[
                  { id: "demo-one", label: "First section" },
                  { id: "demo-two", label: "Second section" },
                  { id: "demo-three", label: "Third section" },
                ]}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-4">
                {["one", "two", "three"].map((n) => (
                  <div key={n} id={`demo-${n}`} className="bg-inner rounded-[16px] p-5 text-[13px]">
                    Section {n}
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </CardRow>
      </Page>
    </Shell>
  );
}
