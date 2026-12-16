// Level 1, Overview (VITA-105, VITA-132, VITA-141): greeting, a headline that names what needs you, widget grid.
// The pen button next to the greeting opens the in-place edit mode (move, resize, add, remove).
import { Suspense } from "react";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { userAgent } from "next/server";
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { Skeleton } from "@/components/ui/primitives";
import { getSetting } from "@/lib/settings";
import { ensureDefaultLayout } from "@/server/dashboard";
import { getDashboard, otherDeviceWith, removedMessage, sizeOn, widgetInfo } from "@/server/dashboard-ops";
import { getAttention } from "@/server/overview";
import { getDatePrefs } from "@/lib/date-prefs";
import { formatDate } from "@/lib/format-date";
import { widgetList, widgetById } from "@/widgets/registry";
import { Dashboard, type TileInfo } from "@/components/overview/Dashboard";
import { TileBoundary } from "@/components/overview/TileBoundary";
import {
  GRID_COLS,
  attentionPhrases,
  attentionVerb,
  displaySize,
  listSeparator,
  type Device,
  type GridItem,
  type Size,
} from "@/components/overview/layout-model";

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
      <Suspense fallback={<Skeleton className="rounded-card h-full min-h-[160px]" />}>
        <Comp size={size} cols={cols} rows={rows} />
      </Suspense>
    </TileBoundary>
  );
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const sp = await searchParams;
  const edit = sp.edit === "1";
  const add = typeof sp.add === "string" ? sp.add : null;
  await ensureDefaultLayout();
  const device = await detectDevice();
  const [dash, name, prefs] = await Promise.all([
    getDashboard(),
    getSetting<string>("profile.name", ""),
    getDatePrefs(),
  ]);
  const layout: GridItem[] = dash[device];
  const attention = await getAttention(layout.map((e) => e.widget));
  const phrases = attentionPhrases(attention);

  const now = new Date();
  // Date and time follow Settings › Date format ("Wed 09.12. 14:05").
  const dateLine = formatDate(now, prefs, { weekday: true, time: true });
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: prefs.timeZone }).format(now),
  );

  const tiles: Record<string, React.ReactNode> = {};
  for (const e of layout)
    tiles[e.widget] = render(e.widget, sizeOn(dash.desktop, device, e), device === "phone" ? GRID_COLS : e.w, e.h);

  // Edit mode: every widget at every size it supports, so a resize shows the new content at once
  // and an added widget appears without a round trip.
  let variants: Record<string, Partial<Record<Size, React.ReactNode>>> | null = null;
  if (edit) {
    variants = {};
    for (const w of widgetList()) {
      const cur = layout.find((e) => e.widget === w.id);
      const curSize = cur ? displaySize(w.sizes, device, cur, dash.desktop) : null;
      variants[w.id] = {};
      for (const s of w.sizes)
        variants[w.id][s] = curSize === s ? tiles[w.id] : render(w.id, s, cur?.w ?? GRID_COLS, cur?.h ?? 4);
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
        minW: i.minW,
        switchesOn: i.switchesOn,
        needs: i.needs,
        removedMessage: removedMessage(i.id, edit ? await otherDeviceWith(i.id, device) : null),
      };
    }),
  );

  return (
    <Shell>
      <Page>
        <Dashboard
          device={device}
          layout={layout}
          desktop={dash.desktop}
          edit={edit}
          add={add}
          tiles={tiles}
          variants={variants}
          infos={infos}
          intro={
            <div className="flex min-w-0 flex-col gap-2">
              <time className="text-muted num font-mono text-[12px] leading-4" dateTime={now.toISOString()}>
                {dateLine}
              </time>
              <h1 className="font-display text-text-soft m-0 text-[clamp(30px,3.6vw,40px)] leading-[1.2] font-normal tracking-[-0.03em] text-balance">
                {greeting(hour)}
                {name ? `, ${name.split(" ")[0]}` : ""}.{" "}
                <span>
                  {phrases.length === 0
                    ? "Nothing needs you right now."
                    : phrases.map((p, i) => (
                        <span key={p.key}>
                          {listSeparator(i, phrases.length)}
                          <Link
                            href={p.href}
                            className="text-text decoration-border-strong hover:text-accent-text hover:decoration-accent underline decoration-1 underline-offset-[6px] transition-[color,text-decoration-color] duration-150 ease-out"
                          >
                            {p.text}
                          </Link>
                        </span>
                      ))}
                  {phrases.length > 0 && ` ${attentionVerb(attention)}`}
                </span>
              </h1>
            </div>
          }
        />
      </Page>
    </Shell>
  );
}
