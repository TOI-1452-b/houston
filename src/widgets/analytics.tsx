// Owned by milestone "2 · Overview (L1)". Last 7 days: tasks done and pages read (VITA-141).
// Reads the projects and reading tables read-only (via the overview numbers query).
// M: two rows of daily bars with totals and short day labels. L: + three-letter weekdays. XL: + the value under every bar and pages per day.
// Each series has its own row and scale, so a few tasks aren't flattened by many pages; every bar shows its value on hover.
import type { WidgetDef, WidgetProps } from "./types";
import { cn } from "@/lib/cn";
import { getOverviewNumbers } from "@/server/overview";
import { TileTitle } from "@/components/ui/tile";

const weekday = (iso: string, long = false) =>
  new Intl.DateTimeFormat("en-GB", { weekday: long ? "long" : "short", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

async function LastSevenDays({ size }: WidgetProps) {
  const { last7 } = await getOverviewNumbers();
  const { days, tasksDone, pagesRead } = last7;
  const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
  const tasks = sum(tasksDone);
  const pages = sum(pagesRead);
  const empty = tasks === 0 && pages === 0;
  const showValues = size === "XL";

  return (
    <section
      data-card=""
      aria-label="Last 7 days"
      className="bg-card border-border rounded-card flex h-full min-w-0 flex-col gap-4 border p-5"
    >
      <div className="flex shrink-0 items-center justify-between gap-3">
        <TileTitle>Last 7 days</TileTitle>
        {size === "XL" && pages > 0 && (
          <span className="text-muted text-[13px]"><span className="num font-mono">{Math.round(pages / 7)}</span> pages a day on average</span>
        )}
      </div>

      {empty ? (
        <p className="text-muted m-0 text-[13px]">
          No tasks done or pages read in the last 7 days. Finish a task or log some reading to see it here.
        </p>
      ) : (
        <figure className="m-0 flex min-h-0 flex-1 flex-col justify-end gap-3">
          <Series
            name="Tasks done"
            unit={["task", "tasks"]}
            total={tasks}
            values={tasksDone}
            days={days}
            color="bg-text-soft"
            showValues={showValues}
          />
          <Series
            name="Pages read"
            unit={["page", "pages"]}
            total={pages}
            values={pagesRead}
            days={days}
            color="bg-muted"
            showValues={showValues}
          />
          {
            <div className="grid grid-cols-[72px_1fr] gap-3">
              <span />
              <div className="grid grid-cols-7 gap-1.5">
                {days.map((d, i) => {
                  const today = i === days.length - 1;
                  return (
                    <span
                      key={d}
                      className={cn("rounded-chip text-center text-[11px]", today ? "bg-chip text-text" : "text-muted")}
                      title={today ? "Today" : weekday(d, true)}
                      aria-current={today ? "date" : undefined}
                    >
                      {size === "M" ? weekday(d).slice(0, 2) : weekday(d)}
                    </span>
                  );
                })}
              </div>
            </div>
          }
          <figcaption className="text-muted text-[12px]">
            Per day, today highlighted. Hover a bar for its value.
          </figcaption>
        </figure>
      )}
    </section>
  );
}

function Series({
  name,
  unit,
  total,
  values,
  days,
  color,
  showValues,
}: {
  name: string;
  unit: [string, string];
  total: number;
  values: number[];
  days: string[];
  color: string;
  showValues: boolean;
}) {
  const max = Math.max(1, ...values);
  const H = 44;
  return (
    <div className="grid grid-cols-[72px_1fr] items-end gap-3">
      <span className="flex flex-col">
        <span className="big num text-[24px] leading-none">{total}</span>
        <span className="text-muted text-[12px]">{name.toLowerCase()}</span>
      </span>
      <div className="grid grid-cols-7 items-end gap-1.5" role="list" aria-label={name}>
        {values.map((v, i) => {
          const label = `${weekday(days[i], true)}: ${v} ${v === 1 ? unit[0] : unit[1]}`;
          return (
            <span
              key={days[i]}
              role="listitem"
              aria-label={label}
              title={label}
              className="flex flex-col items-center gap-1"
            >
              <span
                className={cn("block w-full", v > 0 ? color : "bg-line")}
                style={{ height: v > 0 ? Math.max(4, (v / max) * H) : 2 }}
              />
              {showValues && <span className="text-faint num font-mono text-[11px]">{v}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export const analyticsWidget: WidgetDef = {
  id: "analytics",
  module: "analytics",
  title: "Last 7 days",
  description: "Tasks done and pages read per day over the last week, today highlighted.",
  switchesOn: "Nothing else, analytics only",
  sizes: ["M", "L", "XL"],
  component: (p) => <LastSevenDays {...p} />,
};
