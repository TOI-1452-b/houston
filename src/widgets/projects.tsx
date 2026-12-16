// Owned by milestone "4 · Projects & tasks". Overview tile (design: Projects tile in Main.dc.html; VITA-141).
// S: due count + open tasks. M: + this week's progress bar with its numbers. L: + progress of up to 3 projects.
import type { WidgetDef, WidgetProps } from "./types";
import { Chip, ProgressBar } from "@/components/ui/primitives";
import { Tile } from "@/components/ui/tile";
import { listProjects } from "@/server/projects";
import { projectStatsCached } from "@/server/overview";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

async function ProjectsTile({ size }: WidgetProps) {
  const [stats, projects] = await Promise.all([
    projectStatsCached(),
    size === "L" ? listProjects() : Promise.resolve([]),
  ]);
  const bars = projects.filter((p) => p.status !== "done").slice(0, 3);
  const weekTotal = stats.doneThisWeek + stats.openDueThisWeek;
  return (
    <Tile
      href="/projects"
      className="h-full"
      title="Projects & tasks"
      aria-label={`Projects: ${stats.dueToday} tasks due today or overdue`}
      badge={stats.atRisk > 0 ? <Chip tone="accent">{stats.atRisk} at risk</Chip> : undefined}
      value={stats.dueToday}
      unit="due today or overdue"
      line={
        size === "S"
          ? `${stats.openTasks} open in total`
          : `${plural(stats.openTasks, "open task", "open tasks")} in ${plural(stats.activeProjects, "project", "projects")}`
      }
    >
      {size !== "S" && (
        <div className="mt-auto flex flex-col gap-4">
          <figure className="m-0 flex flex-col gap-1.5">
            <figcaption className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="text-muted">This week, since Monday</span>
              <span className="num">
                {weekTotal ? `${stats.doneThisWeek} of ${weekTotal} done` : "No tasks due this week"}
              </span>
            </figcaption>
            <ProgressBar value={stats.weeklyDonePct ?? 0} />
          </figure>
          {size === "L" && bars.length > 0 && (
            <figure className="m-0 flex flex-col gap-2">
              <figcaption className="text-muted text-[13px]">Project progress</figcaption>
              {bars.map((p) => (
                <div
                  key={p.id}
                  className="grid grid-cols-[minmax(0,140px)_1fr_40px] items-center gap-3 text-[13px]"
                  title={`${p.name}: ${p.progress == null ? "no tasks yet" : `${p.progress}% done`}${p.status === "at_risk" ? ", at risk" : ""}`}
                >
                  <span className="min-w-0 truncate">{p.name}</span>
                  <ProgressBar
                    value={p.progress ?? 0}
                    color={p.status === "at_risk" ? "var(--color-accent)" : undefined}
                  />
                  <span className="num text-muted text-right font-mono">{p.progress == null ? "–" : `${p.progress}%`}</span>
                </div>
              ))}
            </figure>
          )}
        </div>
      )}
    </Tile>
  );
}

export const projectsWidget: WidgetDef = {
  id: "projects",
  module: "projects",
  title: "Projects & tasks",
  description: "Due today, this week's progress and project progress.",
  sizes: ["S", "M", "L"],
  component: (p) => <ProjectsTile {...p} />,
};
