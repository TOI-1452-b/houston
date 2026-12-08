// Owned by milestone "2 · Overview (L1)". Last 7 days: tasks done and pages read.
// Reads the projects and reading tables read-only (via the overview numbers query).
import type { WidgetDef, WidgetProps } from "./types";
import { SmoothLineChart } from "@/components/ui/charts";
import { cn } from "@/lib/cn";
import { getOverviewNumbers } from "@/server/overview";

const TASK = "#EDEBE6";
const PAGE = "#8DB8A9";

const weekday = (iso: string, long = false) =>
  new Intl.DateTimeFormat("en-GB", { weekday: long ? "long" : "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Each series on its own scale so a few tasks aren't flattened by many pages. */
const norm = (v: number[]) => {
  const max = Math.max(1, ...v);
  return v.map((x) => (x / max) * 100);
};

async function LastSevenDays({ size }: WidgetProps) {
  const { last7 } = await getOverviewNumbers();
  const { days, tasksDone, pagesRead } = last7;
  const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
  const tasks = sum(tasksDone);
  const pages = sum(pagesRead);
  const empty = tasks === 0 && pages === 0;
  const best = days.length ? days[pagesRead.indexOf(Math.max(...pagesRead))] : null;

  return (
    <section aria-label="Last 7 days" className="bg-card border-border flex h-full min-w-0 flex-col gap-4 rounded-[24px] border p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="lbl">Last 7 days</span>
        <span className="flex gap-4">
          <Legend color={TASK} label="Tasks done" />
          <Legend color={PAGE} label="Pages read" />
        </span>
      </div>

      {size !== "M" && (
        <div className="flex flex-wrap gap-x-8 gap-y-2">
          <Stat value={tasks} label="tasks done" />
          <Stat value={pages} label="pages read" />
          {size === "XL" && <Stat value={Math.round(pages / 7)} label="pages per day" />}
          {size === "XL" && best && pages > 0 && <Stat value={weekday(best, true)} label="best reading day" small />}
        </div>
      )}

      <div className="mt-auto flex flex-col">
        {empty ? (
          <p className="text-muted m-0 py-6 text-sm">No tasks done or pages read this week yet.</p>
        ) : (
          <SmoothLineChart
            height={size === "M" ? 110 : 140}
            label={`Tasks done and pages read over the last 7 days: ${tasks} tasks, ${pages} pages`}
            series={[
              { values: norm(pagesRead), color: PAGE, fill: "rgba(141,184,169,.12)" },
              { values: norm(tasksDone), color: TASK, fill: "rgba(237,235,230,.08)" },
            ]}
          />
        )}
        <div className="mt-1 grid grid-cols-7">
          {days.map((d, i) => {
            const today = i === days.length - 1;
            return (
              <span key={d} className="flex flex-col items-center gap-0.5">
                <span
                  className={cn(
                    "rounded-full px-1.5 font-mono text-[11px]",
                    today ? "bg-chip text-text" : "text-muted",
                  )}
                  aria-current={today ? "date" : undefined}
                >
                  {today ? "Today" : weekday(d).slice(0, 2)}
                </span>
                {size === "XL" && (
                  <span className="text-faint font-mono text-[10px]">
                    {tasksDone[i]} · {pagesRead[i]}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="lbl flex items-center gap-1.5">
      <span className="h-2 w-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

function Stat({ value, label, small }: { value: React.ReactNode; label: string; small?: boolean }) {
  return (
    <span className="flex items-baseline gap-2">
      <span className={cn("big", small ? "text-[22px]" : "text-[32px]")}>{value}</span>
      <span className="text-muted text-[13px]">{label}</span>
    </span>
  );
}

export const analyticsWidget: WidgetDef = {
  id: "analytics",
  module: "analytics",
  title: "Last 7 days",
  description: "Tasks done and pages read over the last week, today highlighted.",
  switchesOn: "Nothing else, analytics only",
  sizes: ["M", "L", "XL"],
  component: (p) => <LastSevenDays {...p} />,
};
