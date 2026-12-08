// Level 1 · Overview. Milestone "2 · Overview (L1)" extends this (edit mode, sizes, greeting count).
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { getLayout, ensureDefaultLayout } from "@/server/dashboard";
import { widgetById } from "@/widgets/registry";
import type { WidgetSize } from "@/widgets/types";
import { getSetting } from "@/lib/settings";

function greeting(h: number) {
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default async function OverviewPage() {
  await ensureDefaultLayout();
  const [layout, name, tz] = await Promise.all([
    getLayout("desktop"),
    getSetting<string>("profile.name", ""),
    getSetting<string>("profile.timezone", "Europe/Berlin"),
  ]);
  const now = new Date();
  const dateLine = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz })
    .format(now)
    .replace(",", " ·");
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(now));

  return (
    <Shell>
      <Page className="gap-10 pt-12">
        <div className="flex flex-col gap-2">
          <span className="lbl">
            {dateLine} · {time}
          </span>
          <h1 className="font-display m-0 text-[clamp(32px,5vw,48px)] leading-[1.1] font-light tracking-[-0.02em]">
            {greeting(hour)}
            {name ? `, ${name.split(" ")[0]}` : ""}.
          </h1>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:auto-rows-fr">
          {layout.map((item) => {
            const def = widgetById(item.widget);
            if (!def) return null;
            const Comp = def.component;
            return (
              <div
                key={item.widget}
                className="min-w-0 [&>*]:h-full"
                style={{ gridColumn: `span ${item.cols} / span ${item.cols}`, gridRow: `span ${item.rows}` }}
              >
                <Comp size={item.size as WidgetSize} cols={item.cols} rows={item.rows} />
              </div>
            );
          })}
        </div>
      </Page>
    </Shell>
  );
}
