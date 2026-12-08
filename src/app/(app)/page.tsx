// Level 1 · Overview (VITA-105, VITA-132): greeting, urgent headline, widget grid with edit mode.
import { Suspense } from "react";
import { cookies, headers } from "next/headers";
import { userAgent } from "next/server";
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Skeleton } from "@/components/ui/primitives";
import { getSetting } from "@/lib/settings";
import { ensureDefaultLayout } from "@/server/dashboard";
import { getDashboard, otherDeviceWith, removalMessage, widgetInfo } from "@/server/dashboard-ops";
import { getOverviewNumbers } from "@/server/overview";
import { widgetList, widgetById } from "@/widgets/registry";
import { Dashboard, type TileInfo } from "@/components/overview/Dashboard";
import { TileBoundary } from "@/components/overview/TileBoundary";
import { COLS_FOR, urgentLine, type Device, type LayoutEntry, type Size } from "@/components/overview/layout-model";

function greeting(h: number) {
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

async function detectDevice(): Promise<Device> {
  const c = (await cookies()).get("cc-device")?.value;
  if (c === "phone" || c === "desktop") return c;
  return userAgent({ headers: await headers() }).device.type === "mobile" ? "phone" : "desktop";
}

function render(widget: string, size: Size, cols: number, rows: number) {
  const def = widgetById(widget);
  if (!def) return null;
  const Comp = def.component;
  return (
    <TileBoundary title={def.title}>
      <Suspense fallback={<Skeleton className="h-full min-h-[160px] rounded-[24px]" />}>
        <Comp size={size} cols={cols} rows={rows} />
      </Suspense>
    </TileBoundary>
  );
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const edit = (await searchParams).edit === "1";
  await ensureDefaultLayout();
  const device = await detectDevice();
  const [dash, numbers, name, tz] = await Promise.all([
    getDashboard(),
    getOverviewNumbers(),
    getSetting<string>("profile.name", ""),
    getSetting<string>("profile.timezone", "Europe/Berlin"),
  ]);
  const layout: LayoutEntry[] = dash[device];

  const now = new Date();
  // "Tuesday · 8 December" (en-GB has no comma after the weekday, so build it from parts).
  const dateLine = (() => {
    const parts = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("weekday")} · ${get("day")} ${get("month")}`;
  })();
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(now));

  const tiles: Record<string, React.ReactNode> = {};
  for (const e of layout) tiles[e.widget] = render(e.widget, e.size, e.cols, e.rows);

  let variants: Record<string, Partial<Record<Size, React.ReactNode>>> | null = null;
  if (edit) {
    variants = {};
    for (const w of widgetList()) {
      const cur = layout.find((e) => e.widget === w.id);
      variants[w.id] = {};
      for (const s of w.sizes)
        variants[w.id][s] =
          cur?.size === s ? tiles[w.id] : render(w.id, s, device === "phone" ? 12 : COLS_FOR[s], cur?.rows ?? 1);
    }
  }

  const infos: TileInfo[] = await Promise.all(
    widgetList().map(async (w) => {
      const i = widgetInfo(w.id)!;
      return {
        id: i.id,
        title: i.title,
        description: i.description,
        sizes: i.sizes,
        heights: i.heights,
        switchesOn: i.switchesOn,
        needs: i.needs,
        removeMessage: removalMessage(i.id, edit ? await otherDeviceWith(i.id, device) : null),
      };
    }),
  );

  return (
    <Shell>
      <Page className="gap-10 pt-12">
        <div className="flex flex-col gap-2">
          <span className="lbl">
            {dateLine} · {time}
          </span>
          <h1 className="font-display m-0 text-[clamp(30px,5vw,48px)] leading-[1.1] font-light tracking-[-0.02em]">
            {greeting(hour)}
            {name ? `, ${name.split(" ")[0]}` : ""}. <span className="text-muted">{urgentLine(numbers.urgent)}</span>
          </h1>
        </div>
        <Dashboard device={device} layout={layout} edit={edit} tiles={tiles} variants={variants} infos={infos} />
      </Page>
    </Shell>
  );
}
