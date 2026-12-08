// Owned by milestone "4 · Projects & tasks". Overview tile (design: Projects tile in Main.dc.html).
// S: due today count · M: + weekly done ring · L: + project progress bars.
import type { WidgetDef, WidgetProps } from "./types";
import { Chip, ProgressBar, Tile } from "@/components/ui/primitives";
import { ProgressRing } from "@/components/ui/charts";
import { getProjectStats, listProjects } from "@/server/projects";

async function ProjectsTile({ size }: WidgetProps) {
  const [stats, projects] = await Promise.all([getProjectStats(), size === "L" ? listProjects() : Promise.resolve([])]);
  const bars = projects.filter((p) => p.status !== "done").slice(0, 3);
  return (
    <Tile href="/projects" className="h-full" aria-label={`Projects & tasks: ${stats.dueToday} due today`}>
      <div className="flex items-center justify-between gap-2">
        <span className="lbl">Projects &amp; tasks</span>
        {stats.atRisk > 0 && <Chip tone="accent">{stats.atRisk} at risk</Chip>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex flex-col gap-1.5">
          <span className="big text-[80px]">{stats.dueToday}</span>
          <span className="text-muted">
            due today
            {size !== "S" && (
              <>
                {" "}
                · {stats.openTasks} open · {stats.activeProjects} {stats.activeProjects === 1 ? "project" : "projects"}
              </>
            )}
            {size === "S" && <span className="block text-[13px]">{stats.openTasks} open</span>}
          </span>
        </div>
        {size !== "S" && (
          <ProgressRing
            value={stats.weeklyDonePct ?? 0}
            label={stats.weeklyDonePct == null ? "—" : undefined}
            sublabel="THIS WEEK"
          />
        )}
      </div>
      {size === "L" && bars.length > 0 && (
        <div className="flex flex-col gap-2.5">
          {bars.map((p) => (
            <div key={p.id} className="flex items-center gap-3">
              <span className="w-[150px] truncate text-[13px]">{p.name}</span>
              <ProgressBar value={p.progress ?? 0} color={p.status === "at_risk" ? "#F08A6E" : undefined} />
              <span className="text-muted w-9 text-right font-mono text-[11px]">{p.progress == null ? "—" : `${p.progress}%`}</span>
            </div>
          ))}
        </div>
      )}
    </Tile>
  );
}

export const projectsWidget: WidgetDef = {
  id: "projects",
  module: "projects",
  title: "Projects & tasks",
  description: "Due today, this week's done rate and project progress.",
  sizes: ["S", "M", "L"],
  component: (p) => <ProjectsTile {...p} />,
};
